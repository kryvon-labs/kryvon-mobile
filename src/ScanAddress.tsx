import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Linking, StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { parseRecipientAddress } from './protocol/encoding.mjs';
import { useTheme } from './theme';
import { Button, errorText, Notice, Sheet } from './ui';

export function ScanAddress({ close, onAddress }: { close: () => void; onAddress: (address: string) => void }) {
  const { colors } = useTheme();
  const [permission, requestPermission, getPermission] = useCameraPermissions();
  const requested = useRef(false);
  const scanning = useRef(true);
  const [invalid, setInvalid] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!permission?.canAskAgain || permission.granted || requested.current) return;
    requested.current = true;
    void requestPermission().catch(error => setError(errorText(error)));
  }, [permission, requestPermission]);

  useEffect(() => {
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') void getPermission().catch(error => setError(errorText(error)));
    });
    return () => listener.remove();
  }, [getPermission]);

  function handleCode(value: string) {
    if (!scanning.current) return;
    scanning.current = false;
    try {
      onAddress(parseRecipientAddress(value));
    } catch {
      setInvalid(true);
    }
  }

  return <Sheet title="Scan wallet QR" close={close}>
    {!permission ? <ActivityIndicator color={colors.accent} /> : permission.granted ? <>
      <View style={[styles.preview, { borderColor: colors.line }]}>
        <CameraView facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={invalid ? undefined : ({ data }) => handleCode(data)}
          onMountError={({ message }) => setError(message)}
          style={StyleSheet.absoluteFill} />
        <View pointerEvents="none" style={styles.guide} />
      </View>
      {invalid ? <>
        <Notice>Use a QR code containing a valid Kryvon wallet address.</Notice>
        <Button label="Scan again" onPress={() => { scanning.current = true; setInvalid(false); }} />
      </> : <Text style={{ color: colors.mutedStrong, textAlign: 'center', lineHeight: 21 }}>Point the camera at a Kryvon wallet QR code.</Text>}
    </> : <>
      <Text style={{ color: colors.mutedStrong, lineHeight: 21 }}>Allow camera access to scan wallet QR codes.</Text>
      <Button label={permission.canAskAgain ? 'Allow camera' : 'Open camera settings'} icon="scan" onPress={() => {
        const action = permission.canAskAgain ? requestPermission : Linking.openSettings;
        void action().catch(error => setError(errorText(error)));
      }} />
    </>}
    {error !== '' && <Notice>{error}</Notice>}
  </Sheet>;
}

const styles = StyleSheet.create({
  preview: { width: '100%', aspectRatio: 1, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderRadius: 18, overflow: 'hidden', backgroundColor: '#000' },
  guide: { width: '68%', aspectRatio: 1, borderWidth: 2, borderColor: '#fff', borderRadius: 16 },
});
