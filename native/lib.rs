mod keystore;
mod sqisign;

use blake2b_ref::Blake2bBuilder;
use serde::Deserialize;
use serde_json::{json, Value};
use sha3::{Digest, Sha3_256};
use std::ffi::{c_char, CString};
use zeroize::Zeroizing;

use keystore::Wallet;
use sqisign::Sqisign;

type WalletResult<T> = Result<T, &'static str>;
const MAX_REQUEST: usize = 3 * 1024 * 1024;
const MAX_SIGNING_BYTES: usize = 1024 * 1024;

#[derive(Deserialize)]
#[serde(tag = "method", rename_all = "camelCase", deny_unknown_fields)]
enum Request {
    Create {
        password: String,
        #[serde(rename = "createdAt")]
        created_at: String,
    },
    Unlock {
        password: String,
        text: String,
    },
    Sign {
        password: String,
        text: String,
        context: String,
        body: String,
    },
}

fn hex_string(bytes: &[u8]) -> String {
    format!("0x{}", hex::encode(bytes))
}

fn decode(value: &str, limit: usize) -> WalletResult<Vec<u8>> {
    let raw = value.strip_prefix("0x").ok_or("Invalid hex data.")?;
    if raw.is_empty()
        || raw.len() > limit * 2
        || !raw
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    {
        return Err("Invalid hex data.");
    }
    hex::decode(raw).map_err(|_| "Invalid hex data.")
}

fn transaction_hash(body: &[u8]) -> [u8; 32] {
    let mut output = [0; 32];
    let mut hash = Blake2bBuilder::new(32)
        .personal(b"ckb-default-hash")
        .build();
    hash.update(body);
    hash.finalize(&mut output);
    output
}

fn handle(request: Request) -> WalletResult<Value> {
    let sqisign = Sqisign::new();
    match request {
        Request::Create {
            password,
            created_at,
        } => {
            let password = Zeroizing::new(password);
            let wallet = Wallet::create(&password, created_at, &sqisign)?;
            Ok(json!(wallet))
        }
        Request::Unlock { password, text } => {
            let password = Zeroizing::new(password);
            let (wallet, private) = Wallet::open(&text, &password, &sqisign)?;
            wallet.validate_key(&private, &sqisign)?;
            Ok(json!(wallet))
        }
        Request::Sign {
            password,
            text,
            context,
            body,
        } => {
            let password = Zeroizing::new(password);
            let context = decode(&context, MAX_SIGNING_BYTES)?;
            let body = decode(&body, MAX_SIGNING_BYTES)?;
            let (wallet, private) = Wallet::open(&text, &password, &sqisign)?;
            let public = sqisign.public_key_from_private(&private);
            let digest = Sha3_256::digest(&context);
            let signature = sqisign
                .sign(&digest, &private)
                .map_err(|_| "Payment signing failed.")?;
            if !sqisign.verify(&digest, &signature, public).unwrap_or(false) {
                return Err("Payment signature verification failed.");
            }
            Ok(json!({
                "publicKey": wallet.public_key,
                "signature": hex_string(&signature),
                "txid": hex_string(&transaction_hash(&body)),
            }))
        }
    }
}

fn process(bytes: &[u8]) -> WalletResult<Value> {
    let request = serde_json::from_slice(bytes).map_err(|_| "Invalid wallet request.")?;
    handle(request)
}

/// Callers keep the request buffer readable for the duration of this call.
/// The returned UTF-8 string belongs to Rust and must be freed with kryvon_wallet_free.
#[no_mangle]
pub unsafe extern "C" fn kryvon_wallet_request(data: *const u8, length: usize) -> *mut c_char {
    let result = std::panic::catch_unwind(|| {
        if data.is_null() || length > MAX_REQUEST {
            return Err("Wallet request is too large or empty.");
        }
        process(unsafe { std::slice::from_raw_parts(data, length) })
    })
    .unwrap_or(Err("Wallet operation failed."));
    let envelope = match result {
        Ok(result) => json!({ "result": result }),
        Err(error) => json!({ "error": error }),
    };
    CString::new(envelope.to_string())
        .expect("JSON escapes NUL bytes")
        .into_raw()
}

/// Free a result obtained from kryvon_wallet_request exactly once.
#[no_mangle]
pub unsafe extern "C" fn kryvon_wallet_free(data: *mut c_char) {
    if !data.is_null() {
        drop(unsafe { CString::from_raw(data) });
    }
}

#[cfg(test)]
mod tests;
