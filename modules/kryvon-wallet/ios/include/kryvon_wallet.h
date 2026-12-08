#ifndef KRYVON_WALLET_H
#define KRYVON_WALLET_H
#include <stddef.h>
#include <stdint.h>

char *kryvon_wallet_request(const uint8_t *data, size_t length);
void kryvon_wallet_free(char *data);
#endif
