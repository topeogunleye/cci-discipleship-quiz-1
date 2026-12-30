/**
 * nativeBridge.ts — Capacitor 8 bridge for Android & iOS native shells.
 * Degrades cleanly to standard Web APIs on desktop/mobile browsers.
 */
import { Capacitor, SystemBars, SystemBarsStyle, SystemBarType } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

export const isNativePlatform = (): boolean => {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
};

export function syncNativeSystemBars(theme: 'light' | 'dark'): void {
  if (!isNativePlatform()) return;
  const style = theme === 'dark' ? SystemBarsStyle.Dark : SystemBarsStyle.Light;
  void SystemBars.setStyle({ bar: SystemBarType.StatusBar, style }).catch(() => {});
  void SystemBars.setStyle({ bar: SystemBarType.NavigationBar, style }).catch(() => {});
}

export function registerNativeLifecycle(handlers: {
  onBackButton?: () => boolean;
  onResume?: () => void;
}): () => void {
  if (!isNativePlatform()) return () => {};

  const removers: Array<Promise<{ remove: () => Promise<void> }>> = [];

  if (handlers.onBackButton) {
    const cb = handlers.onBackButton;
    removers.push(
      App.addListener('backButton', ({ canGoBack }) => {
        const handled = cb();
        if (!handled && !canGoBack) {
          void App.exitApp();
        }
      }),
    );
  }

  if (handlers.onResume) {
    const cb = handlers.onResume;
    removers.push(
      App.addListener('appStateChange', ({ isActive }) => {
        if (isActive) cb();
      }),
    );
  }

  return () => {
    for (const p of removers) {
      void p.then((handle) => handle.remove()).catch(() => {});
    }
  };
}

export async function shareStudyText(options: {
  title: string;
  text: string;
  filename?: string;
}): Promise<'native' | 'web' | 'clipboard' | 'unsupported'> {
  if (isNativePlatform()) {
    try {
      if (options.filename) {
        const file = await Filesystem.writeFile({
          path: options.filename,
          data: options.text,
          directory: Directory.Cache,
          encoding: Encoding.UTF8,
        });
        await Share.share({
          title: options.title,
          text: options.title,
          files: [file.uri],
          dialogTitle: options.title,
        });
      } else {
        await Share.share({
          title: options.title,
          text: options.text,
          dialogTitle: options.title,
        });
      }
      return 'native';
    } catch {
      // Fall through to clipboard
    }
  }

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: options.title, text: options.text });
      return 'web';
    } catch {
      // User cancelled or unsupported
    }
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(options.text);
      return 'clipboard';
    } catch {
      return 'unsupported';
    }
  }

  return 'unsupported';
}
