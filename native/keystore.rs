use bech32::{
    primitives::iter::{ByteIterExt, Fe32IterExt},
    Bech32m, Fe32, Hrp,
};
use chrono::{DateTime, SecondsFormat};
use ring::{
    aead::{self, Aad, LessSafeKey, Nonce, UnboundKey},
    pbkdf2,
    rand::{SecureRandom, SystemRandom},
};
use serde::{Deserialize, Serialize};
use sha3::{Digest, Sha3_256};
use std::num::NonZeroU32;
use subtle::ConstantTimeEq;
use zeroize::Zeroizing;

use crate::sqisign::{PrivateKey, Sqisign, PUBLIC_KEY_BYTES, SECRET_KEY_BYTES};
use crate::{decode, hex_string, WalletResult};

const FORMAT: &str = "kryvon-wallet";
const KEY_ALGORITHM: &str = "SQIsign-p324_3";
const ITERATIONS: u32 = 600_000;
const INVALID_BACKUP: &str = "Unsupported or damaged Kryvon wallet backup.";
const UNLOCK_ERROR: &str = "Incorrect password or damaged wallet backup.";

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Wallet {
    format: String,
    version: u8,
    created_at: String,
    pub address: String,
    pub public_key: String,
    key_algorithm: String,
    address_format: AddressFormat,
    crypto: Encryption,
}

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct AddressFormat {
    encoding: String,
    hrp: String,
    version: u8,
    hash: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Encryption {
    algorithm: String,
    key_length: u16,
    iv: String,
    tag_length: u8,
    kdf: Kdf,
    ciphertext: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Kdf {
    algorithm: String,
    hash: String,
    iterations: u32,
    salt: String,
}

fn address_format() -> AddressFormat {
    AddressFormat {
        encoding: "Bech32m".into(),
        hrp: "kry".into(),
        version: 0,
        hash: "SHA3-256".into(),
    }
}

fn address(public: &[u8]) -> String {
    let hrp = Hrp::parse("kry").expect("valid Kryvon HRP");
    let hash = Sha3_256::digest(public);
    std::iter::once(Fe32::Q)
        .chain(hash.into_iter().bytes_to_fes())
        .with_checksum::<Bech32m>(&hrp)
        .chars()
        .collect()
}

fn valid_date(value: &str) -> bool {
    value.len() == 24
        && DateTime::parse_from_rfc3339(value)
            .is_ok_and(|date| date.to_utc().to_rfc3339_opts(SecondsFormat::Millis, true) == value)
}

fn validate_password(password: &str) -> WalletResult<()> {
    if password.chars().count() < 8 || password.encode_utf16().count() > 1024 {
        return Err("Use a password with 8 to 1,024 characters.");
    }
    Ok(())
}

fn random<const N: usize>() -> WalletResult<[u8; N]> {
    let mut bytes = [0; N];
    SystemRandom::new()
        .fill(&mut bytes)
        .map_err(|_| "Device randomness is unavailable.")?;
    Ok(bytes)
}

fn fixed<const N: usize>(value: &str) -> WalletResult<[u8; N]> {
    decode(value, N)
        .ok()
        .and_then(|bytes| bytes.try_into().ok())
        .ok_or(INVALID_BACKUP)
}

impl Wallet {
    fn parse(text: &str) -> WalletResult<Self> {
        if text.len() > 8192 {
            return Err("Wallet JSON must be at most 8 KB.");
        }
        let wallet: Self = serde_json::from_str(text).map_err(|_| INVALID_BACKUP)?;
        let c = &wallet.crypto;
        let k = &c.kdf;
        if wallet.format != FORMAT
            || wallet.version != 1
            || wallet.key_algorithm != KEY_ALGORITHM
            || !valid_date(&wallet.created_at)
            || wallet.address_format != address_format()
            || c.algorithm != "AES-GCM"
            || c.key_length != 256
            || c.tag_length != 128
            || k.algorithm != "PBKDF2"
            || k.hash != "SHA-256"
            || !(ITERATIONS..=2_000_000).contains(&k.iterations)
            || wallet.address != address(&fixed::<PUBLIC_KEY_BYTES>(&wallet.public_key)?)
        {
            return Err(INVALID_BACKUP);
        }
        fixed::<{ SECRET_KEY_BYTES + 16 }>(&c.ciphertext)?;
        fixed::<12>(&c.iv)?;
        fixed::<32>(&k.salt)?;
        Ok(wallet)
    }

    fn metadata(&self) -> Vec<u8> {
        let f = &self.address_format;
        let c = &self.crypto;
        let k = &c.kdf;
        serde_json::json!([
            self.format,
            self.version,
            self.created_at,
            self.address,
            self.public_key,
            self.key_algorithm,
            f.encoding,
            f.hrp,
            f.version,
            f.hash,
            c.algorithm,
            c.key_length,
            c.iv,
            c.tag_length,
            k.algorithm,
            k.hash,
            k.iterations,
            k.salt
        ])
        .to_string()
        .into_bytes()
    }

    fn encryption_key(&self, password: &str) -> WalletResult<LessSafeKey> {
        let kdf = &self.crypto.kdf;
        let mut key = Zeroizing::new([0u8; 32]);
        let iterations = NonZeroU32::new(kdf.iterations).ok_or(INVALID_BACKUP)?;
        pbkdf2::derive(
            pbkdf2::PBKDF2_HMAC_SHA256,
            iterations,
            &fixed::<32>(&kdf.salt)?,
            password.as_bytes(),
            &mut *key,
        );
        UnboundKey::new(&aead::AES_256_GCM, &*key)
            .map(LessSafeKey::new)
            .map_err(|_| "Wallet encryption is unavailable.")
    }

    pub fn create(password: &str, created_at: String, sqisign: &Sqisign) -> WalletResult<Self> {
        validate_password(password)?;
        if !valid_date(&created_at) {
            return Err("Invalid wallet creation date.");
        }
        let keys = sqisign
            .keypair()
            .map_err(|_| "Wallet key generation failed.")?;
        let wallet = Self {
            format: FORMAT.into(),
            version: 1,
            created_at,
            address: address(&keys.public),
            public_key: hex_string(&keys.public),
            key_algorithm: KEY_ALGORITHM.into(),
            address_format: address_format(),
            crypto: Encryption {
                algorithm: "AES-GCM".into(),
                key_length: 256,
                iv: String::new(),
                tag_length: 128,
                kdf: Kdf {
                    algorithm: "PBKDF2".into(),
                    hash: "SHA-256".into(),
                    iterations: ITERATIONS,
                    salt: String::new(),
                },
                ciphertext: String::new(),
            },
        };
        wallet.encrypt(&keys.private, password)
    }

    pub fn encrypt(mut self, private: &PrivateKey, password: &str) -> WalletResult<Self> {
        validate_password(password)?;
        self.crypto.iv = hex_string(&random::<12>()?);
        self.crypto.kdf.salt = hex_string(&random::<32>()?);
        let mut bytes = Zeroizing::new(Vec::with_capacity(SECRET_KEY_BYTES + 16));
        bytes.extend_from_slice(private.as_bytes());
        self.encryption_key(password)?
            .seal_in_place_append_tag(
                Nonce::assume_unique_for_key(fixed::<12>(&self.crypto.iv)?),
                Aad::from(self.metadata()),
                &mut *bytes,
            )
            .map_err(|_| "Wallet encryption failed.")?;
        self.crypto.ciphertext = hex_string(&bytes);
        Ok(self)
    }

    pub fn open(text: &str, password: &str, sqisign: &Sqisign) -> WalletResult<(Self, PrivateKey)> {
        validate_password(password)?;
        let wallet = Self::parse(text)?;
        let mut bytes = Zeroizing::new(decode(&wallet.crypto.ciphertext, SECRET_KEY_BYTES + 16)?);
        let plaintext = wallet
            .encryption_key(password)?
            .open_in_place(
                Nonce::assume_unique_for_key(fixed::<12>(&wallet.crypto.iv)?),
                Aad::from(wallet.metadata()),
                &mut bytes,
            )
            .map_err(|_| UNLOCK_ERROR)?;
        let private = sqisign
            .private_key_from_bytes(plaintext.to_vec())
            .map_err(|_| UNLOCK_ERROR)?;
        let public = fixed::<PUBLIC_KEY_BYTES>(&wallet.public_key)?;
        if !bool::from(public.ct_eq(sqisign.public_key_from_private(&private))) {
            return Err(UNLOCK_ERROR);
        }
        Ok((wallet, private))
    }

    pub fn validate_key(&self, private: &PrivateKey, sqisign: &Sqisign) -> WalletResult<()> {
        let challenge = random::<32>()?;
        let signature = sqisign
            .sign(&challenge, private)
            .map_err(|_| UNLOCK_ERROR)?;
        let public = fixed::<PUBLIC_KEY_BYTES>(&self.public_key)?;
        if !sqisign
            .verify(&challenge, &signature, &public)
            .unwrap_or(false)
        {
            return Err(UNLOCK_ERROR);
        }
        Ok(())
    }
}
