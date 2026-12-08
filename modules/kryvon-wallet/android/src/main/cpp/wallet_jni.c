#include <jni.h>
#include <string.h>
#include "kryvon_wallet.h"

JNIEXPORT jbyteArray JNICALL
Java_org_kryvon_wallet_KryvonWalletModule_runNative(JNIEnv *env, jobject module, jbyteArray request)
{
    (void)module;
    jsize length = (*env)->GetArrayLength(env, request);
    jbyte *data = (*env)->GetByteArrayElements(env, request, NULL);
    if (data == NULL) return NULL;
    char *response = kryvon_wallet_request((const uint8_t *)data, (size_t)length);
    (*env)->ReleaseByteArrayElements(env, request, data, JNI_ABORT);

    jsize response_size = (jsize)strlen(response);
    jbyteArray bytes = (*env)->NewByteArray(env, response_size);
    if (bytes != NULL) {
        (*env)->SetByteArrayRegion(env, bytes, 0, response_size, (const jbyte *)response);
    }
    kryvon_wallet_free(response);
    return bytes;
}
