//! ENT-05 F772: Envelope encryption at rest for provider API keys, OIDC secrets, and webhook
//! secrets using `ring::aead::AES_256_GCM` with a 96-bit CSPRNG nonce (`SPEKIN_MASTER_KEY`).

use ring::aead::{AES_256_GCM, Aad, LessSafeKey, Nonce, UnboundKey};
use ring::digest::{SHA256, digest};

const PREFIX: &str = "enc:v1:";

#[derive(Clone)]
pub struct MasterKey {
    bytes: [u8; 32],
}

impl MasterKey {
    pub fn from_secret(raw: &str) -> Option<Self> {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return None;
        }
        if trimmed.len() == 64
            && let Some(decoded) = decode_hex(trimmed)
            && let Ok(arr) = <[u8; 32]>::try_from(decoded.as_slice())
        {
            return Some(Self { bytes: arr });
        }
        let d = digest(&SHA256, trimmed.as_bytes());
        let mut bytes = [0_u8; 32];
        bytes.copy_from_slice(d.as_ref());
        Some(Self { bytes })
    }

    pub fn from_env() -> Option<Self> {
        std::env::var("SPEKIN_MASTER_KEY")
            .ok()
            .and_then(|v| Self::from_secret(&v))
    }

    pub fn encrypt(&self, plaintext: &str) -> Result<String, String> {
        if plaintext.is_empty() || plaintext.starts_with(PREFIX) {
            return Ok(plaintext.to_owned());
        }
        let unbound = UnboundKey::new(&AES_256_GCM, &self.bytes)
            .map_err(|_| "invalid AES-256-GCM key".to_owned())?;
        let key = LessSafeKey::new(unbound);
        let mut nonce_bytes = [0_u8; 12];
        getrandom::fill(&mut nonce_bytes).map_err(|e| format!("CSPRNG error: {e}"))?;
        let nonce = Nonce::assume_unique_for_key(nonce_bytes);
        let mut in_out = plaintext.as_bytes().to_vec();
        key.seal_in_place_append_tag(nonce, Aad::empty(), &mut in_out)
            .map_err(|_| "AES-256-GCM encryption failed".to_owned())?;
        Ok(format!(
            "{PREFIX}{}:{}",
            encode_hex(&nonce_bytes),
            encode_hex(&in_out)
        ))
    }

    pub fn decrypt(&self, stored: &str) -> Result<String, String> {
        let Some(rest) = stored.strip_prefix(PREFIX) else {
            return Ok(stored.to_owned());
        };
        let Some((nonce_hex, ct_hex)) = rest.split_once(':') else {
            return Err("malformed encrypted secret envelope".to_owned());
        };
        let nonce_vec = decode_hex(nonce_hex)
            .ok_or_else(|| "invalid nonce hex in secret envelope".to_owned())?;
        let nonce_arr: [u8; 12] = nonce_vec
            .as_slice()
            .try_into()
            .map_err(|_| "invalid AES-256-GCM nonce length".to_owned())?;
        let mut in_out = decode_hex(ct_hex)
            .ok_or_else(|| "invalid ciphertext hex in secret envelope".to_owned())?;
        let unbound = UnboundKey::new(&AES_256_GCM, &self.bytes)
            .map_err(|_| "invalid AES-256-GCM key".to_owned())?;
        let key = LessSafeKey::new(unbound);
        let plain = key
            .open_in_place(
                Nonce::assume_unique_for_key(nonce_arr),
                Aad::empty(),
                &mut in_out,
            )
            .map_err(|_| "AES-256-GCM authentication tag mismatch".to_owned())?;
        String::from_utf8(plain.to_vec()).map_err(|_| "decrypted secret is not UTF-8".to_owned())
    }

    pub fn derive_hmac_key(&self, context: &[u8]) -> [u8; 32] {
        let key = ring::hmac::Key::new(ring::hmac::HMAC_SHA256, &self.bytes);
        let tag = ring::hmac::sign(&key, context);
        let mut out = [0_u8; 32];
        out.copy_from_slice(tag.as_ref());
        out
    }
}

fn encode_hex(bytes: &[u8]) -> String {
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        s.push_str(&format!("{b:02x}"));
    }
    s
}

fn decode_hex(hex: &str) -> Option<Vec<u8>> {
    if !hex.len().is_multiple_of(2) {
        return None;
    }
    let mut out = Vec::with_capacity(hex.len() / 2);
    for idx in (0..hex.len()).step_by(2) {
        let byte = u8::from_str_radix(hex.get(idx..idx + 2)?, 16).ok()?;
        out.push(byte);
    }
    Some(out)
}
