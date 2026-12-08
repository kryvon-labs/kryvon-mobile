// SPDX-License-Identifier: Apache-2.0

#include <api.h>
#include <fp2.h>
#include <mem.h>
#include <stddef.h>

_Static_assert(CRYPTO_PUBLICKEYBYTES == 83, "Kryvon requires SQIsign Level I public keys");
_Static_assert(CRYPTO_SECRETKEYBYTES == 270, "Kryvon requires SQIsign Level I secret keys");
_Static_assert(CRYPTO_BYTES == 200, "Kryvon requires round-3 SQIsign Level I signatures");

// Read sizes from the same headers used to compile the native API.
SQISIGN_API
size_t
sqi_rust_public_key_bytes(void)
{
    return CRYPTO_PUBLICKEYBYTES;
}

SQISIGN_API
size_t
sqi_rust_secret_key_bytes(void)
{
    return CRYPTO_SECRETKEYBYTES;
}

SQISIGN_API
size_t
sqi_rust_signature_bytes(void)
{
    return CRYPTO_BYTES;
}

SQISIGN_API
const char *
sqi_rust_algorithm(void)
{
    return CRYPTO_ALGNAME;
}

SQISIGN_API
const char *
sqi_rust_implementation(void)
{
    return SQISIGN_RUST_IMPLEMENTATION;
}

SQISIGN_API
int
sqi_rust_keypair(unsigned char *pk, unsigned char *sk)
{
    return crypto_sign_keypair(pk, sk);
}

SQISIGN_API
int
sqi_rust_sign(unsigned char *sig,
              unsigned long long *siglen,
              const unsigned char *message,
              unsigned long long message_len,
              const unsigned char *sk)
{
    return crypto_sign_signature(sig, siglen, message, message_len, sk);
}

SQISIGN_API
int
sqi_rust_verify(const unsigned char *sig,
                unsigned long long siglen,
                const unsigned char *message,
                unsigned long long message_len,
                const unsigned char *pk)
{
    if (siglen != CRYPTO_BYTES)
        return -1;
    fp2_t coefficient;
    if (!fp2_decode(&coefficient, pk) || !fp2_decode(&coefficient, sig))
        return -1;
    return crypto_sign_verify(sig, siglen, message, message_len, pk);
}

SQISIGN_API
void
sqi_rust_clear_secret(unsigned char *sk, size_t sklen)
{
    sqisign_secure_clear(sk, sklen);
}
