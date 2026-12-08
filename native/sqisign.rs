// SPDX-License-Identifier: Apache-2.0

use std::ffi::{c_char, c_int, c_ulonglong, CStr};

pub const PUBLIC_KEY_BYTES: usize = 83;
pub const SECRET_KEY_BYTES: usize = 270;
pub const SIGNATURE_BYTES: usize = 200;

extern "C" {
    fn sqi_rust_public_key_bytes() -> usize;
    fn sqi_rust_secret_key_bytes() -> usize;
    fn sqi_rust_signature_bytes() -> usize;
    fn sqi_rust_algorithm() -> *const c_char;
    fn sqi_rust_implementation() -> *const c_char;
    fn sqi_rust_keypair(pk: *mut u8, sk: *mut u8) -> c_int;
    fn sqi_rust_sign(
        sig: *mut u8,
        siglen: *mut c_ulonglong,
        message: *const u8,
        message_len: c_ulonglong,
        sk: *const u8,
    ) -> c_int;
    fn sqi_rust_verify(
        sig: *const u8,
        siglen: c_ulonglong,
        message: *const u8,
        message_len: c_ulonglong,
        pk: *const u8,
    ) -> c_int;
    fn sqi_rust_clear_secret(sk: *mut u8, sklen: usize);
}

pub struct PrivateKey(Vec<u8>);

impl PrivateKey {
    pub fn as_bytes(&self) -> &[u8] {
        &self.0
    }
}

impl Drop for PrivateKey {
    fn drop(&mut self) {
        // SAFETY: the buffer is writable and remains allocated until Drop returns.
        unsafe { sqi_rust_clear_secret(self.0.as_mut_ptr(), self.0.len()) };
    }
}

pub struct KeyPair {
    pub public: [u8; PUBLIC_KEY_BYTES],
    pub private: PrivateKey,
}

pub struct Sqisign {
    pub algorithm: &'static str,
}

impl Sqisign {
    pub fn new() -> Self {
        // SAFETY: these no-argument getters return sizes and static NUL-terminated strings.
        unsafe {
            assert_eq!(sqi_rust_public_key_bytes(), PUBLIC_KEY_BYTES);
            assert_eq!(sqi_rust_secret_key_bytes(), SECRET_KEY_BYTES);
            assert_eq!(sqi_rust_signature_bytes(), SIGNATURE_BYTES);
            assert_eq!(CStr::from_ptr(sqi_rust_implementation()).to_bytes(), b"ref");
            Self {
                algorithm: CStr::from_ptr(sqi_rust_algorithm()).to_str().unwrap(),
            }
        }
    }

    pub fn private_key_from_bytes(&self, bytes: Vec<u8>) -> Result<PrivateKey, String> {
        let private_key = PrivateKey(bytes);
        if private_key.0.len() != SECRET_KEY_BYTES {
            return Err(format!(
                "Private key must contain exactly {} bytes for {} (got {})",
                SECRET_KEY_BYTES,
                self.algorithm,
                private_key.0.len()
            ));
        }
        Ok(private_key)
    }

    pub fn public_key_from_private<'a>(&self, private_key: &'a PrivateKey) -> &'a [u8] {
        // secret_key_to_bytes() in src/signature/ref/lvlx/encode_secret.c writes
        // public_key_to_bytes() first. Recovery therefore needs only this private
        // key's serialized prefix, with no separately supplied public key.
        &private_key.0[..PUBLIC_KEY_BYTES]
    }

    pub fn keypair(&self) -> Result<KeyPair, String> {
        let mut keys = KeyPair {
            public: [0; PUBLIC_KEY_BYTES],
            private: PrivateKey(vec![0; SECRET_KEY_BYTES]),
        };
        // SAFETY: both output buffers have the sizes required by this native build.
        let result =
            unsafe { sqi_rust_keypair(keys.public.as_mut_ptr(), keys.private.0.as_mut_ptr()) };
        if result != 0 {
            return Err(format!("Key generation failed (code {result})"));
        }
        Ok(keys)
    }

    pub fn sign(
        &self,
        message: &[u8],
        private_key: &PrivateKey,
    ) -> Result<[u8; SIGNATURE_BYTES], String> {
        let mut signature = [0; SIGNATURE_BYTES];
        let mut signature_len: c_ulonglong = 0;
        let message_len = c_ulonglong::try_from(message.len()).map_err(|e| e.to_string())?;
        // SAFETY: the output has the native signature size, the private key has the
        // required size, and the message slice is valid for message_len bytes.
        let result = unsafe {
            sqi_rust_sign(
                signature.as_mut_ptr(),
                &mut signature_len,
                message.as_ptr(),
                message_len,
                private_key.0.as_ptr(),
            )
        };
        if result != 0 {
            return Err(format!("Signing failed (code {result})"));
        }
        if signature_len != SIGNATURE_BYTES as c_ulonglong {
            return Err(format!("Unexpected signature length: {signature_len}"));
        }
        Ok(signature)
    }

    pub fn verify(
        &self,
        message: &[u8],
        signature: &[u8],
        public_key: &[u8],
    ) -> Result<bool, String> {
        if public_key.len() != PUBLIC_KEY_BYTES {
            return Err("Incorrect public key length".into());
        }
        if signature.len() != SIGNATURE_BYTES {
            return Err("Incorrect signature length".into());
        }
        let signature_len = c_ulonglong::try_from(signature.len()).map_err(|e| e.to_string())?;
        let message_len = c_ulonglong::try_from(message.len()).map_err(|e| e.to_string())?;
        // SAFETY: the public key has the native size, both slices match their lengths,
        // and the native API rejects nonstandard signature lengths before reading them.
        let result = unsafe {
            sqi_rust_verify(
                signature.as_ptr(),
                signature_len,
                message.as_ptr(),
                message_len,
                public_key.as_ptr(),
            )
        };
        Ok(result == 0)
    }
}

impl Default for Sqisign {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::Sqisign;

    #[test]
    fn round_trip_and_reject_modified_inputs() {
        let sqisign = Sqisign::new();
        let keys = sqisign.keypair().unwrap();
        let other_keys = sqisign.keypair().unwrap();
        let recovered_public = sqisign.public_key_from_private(&keys.private);
        assert_eq!(recovered_public, keys.public);

        for message in [
            b"".as_slice(),
            b"SQIsign Rust experiment".as_slice(),
            "سلام SQIsign".as_bytes(),
        ] {
            let signature = sqisign.sign(message, &keys.private).unwrap();
            assert_eq!(signature.len(), super::SIGNATURE_BYTES);
            assert!(sqisign
                .verify(message, &signature, &recovered_public)
                .unwrap());
            assert!(!sqisign
                .verify(message, &signature, &other_keys.public)
                .unwrap());

            let mut changed_message = message.to_vec();
            changed_message.push(b'!');
            assert!(!sqisign
                .verify(&changed_message, &signature, &keys.public)
                .unwrap());

            let mut changed_signature = signature.clone();
            changed_signature[0] ^= 1;
            assert!(!sqisign
                .verify(message, &changed_signature, &keys.public)
                .unwrap());
            assert!(sqisign
                .verify(message, &signature[..signature.len() - 1], &keys.public)
                .is_err());
        }
    }

    #[test]
    fn recover_from_private_bytes_after_dropping_the_original_keypair() {
        let sqisign = Sqisign::new();
        let keys = sqisign.keypair().unwrap();
        let expected_public = keys.public.clone();
        let private_bytes = keys.private.as_bytes().to_vec();
        drop(keys);

        let private_key = sqisign.private_key_from_bytes(private_bytes).unwrap();
        let recovered_public = sqisign.public_key_from_private(&private_key);
        assert_eq!(recovered_public, expected_public);

        for length in [0, super::SECRET_KEY_BYTES - 1, super::SECRET_KEY_BYTES + 1] {
            assert!(sqisign.private_key_from_bytes(vec![0; length]).is_err());
        }
    }

    #[test]
    fn bundled_round_three_known_answers() {
        let sqisign = Sqisign::new();
        let mut count = 0;
        for vector in include_str!("../tests/fixtures/sqisign-kat.rsp")
            .split("\n\n")
            .filter(|vector| vector.starts_with("count = "))
        {
            let field = |name: &str| {
                vector
                    .lines()
                    .find_map(|line| line.strip_prefix(name))
                    .unwrap()
            };
            let decode = |hex: &str| {
                (0..hex.len())
                    .step_by(2)
                    .map(|index| u8::from_str_radix(&hex[index..index + 2], 16).unwrap())
                    .collect::<Vec<_>>()
            };
            let message = decode(field("msg = "));
            let public_key = decode(field("pk = "));
            let signed_message = decode(field("sm = "));
            assert_eq!(&signed_message[super::SIGNATURE_BYTES..], message);
            assert!(sqisign
                .verify(
                    &message,
                    &signed_message[..super::SIGNATURE_BYTES],
                    &public_key
                )
                .unwrap());
            let private_key = sqisign
                .private_key_from_bytes(decode(field("sk = ")))
                .unwrap();
            assert_eq!(sqisign.public_key_from_private(&private_key), public_key);
            count += 1;
        }
        assert_eq!(count, 8);
    }

    #[test]
    fn invalid_public_keys_and_signature_lengths_fail() {
        let sqisign = Sqisign::new();
        for size in [0, 82, 84] {
            assert!(sqisign.verify(b"", &[0; 200], &vec![0; size]).is_err());
        }
        for size in [0, 199, 201] {
            assert!(sqisign.verify(b"", &vec![0; size], &[0; 83]).is_err());
        }
        assert!(!sqisign.verify(b"", &[0; 200], &[0; 83]).unwrap());
        assert!(!sqisign.verify(b"", &[255; 200], &[255; 83]).unwrap());
    }
}
