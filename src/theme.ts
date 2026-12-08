import { createContext, useContext } from 'react';
import { Platform } from 'react-native';

export const dark = {
  bg: '#07090c', surface: '#101419', raised: '#151b22', line: '#242c35',
  text: '#f1f5f9', muted: '#9caaba', accent: '#62e0ee', tint: '#112b33',
  onAccent: '#06232a', error: '#ff9ca4', errorBg: '#291b23', mutedStrong: '#bdc9d4',
  card: ['#142730', '#10171f', '#0d1117'] as [string, string, string], ring: '#223b46',
};

export const light: typeof dark = {
  bg: '#f7f9fb', surface: '#fff', raised: '#eef3f6', line: '#dce6ed',
  text: '#0b1220', muted: '#526173', accent: '#08758a', tint: '#e0f4f7',
  onAccent: '#ffffff', error: '#a52f42', errorBg: '#fcecf0', mutedStrong: '#435265',
  card: ['#e0f4f7', '#f5fcfd', '#ffffff'], ring: '#cfe7ed',
};

export const Theme = createContext({ colors: dark, isDark: true });
export function useTheme() { return useContext(Theme); }
export const mono = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' });
