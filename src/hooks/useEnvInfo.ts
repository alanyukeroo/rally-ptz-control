import { useEffect, useState } from 'react';
import { basicEnv, detailedEnv } from '../lib/env';
import type { BasicEnv } from '../lib/env';

export interface EnvInfo extends BasicEnv {
  /** Permission state for { name: 'camera', panTiltZoom: true } */
  ptzPermission: string;
  cameraPermission: string;
}

export function useEnvInfo(): EnvInfo {
  const [info, setInfo] = useState<EnvInfo>(() => ({
    ...basicEnv(),
    ptzPermission: 'unknown',
    cameraPermission: 'unknown',
  }));

  useEffect(() => {
    let cancelled = false;
    const cleanups: (() => void)[] = [];

    void detailedEnv().then((d) => {
      if (!cancelled) setInfo((p) => ({ ...p, ...d }));
    });

    const watch = async (descriptor: object, field: 'ptzPermission' | 'cameraPermission') => {
      try {
        const status = await navigator.permissions.query(descriptor as PermissionDescriptor);
        if (cancelled) return;
        const update = () => setInfo((p) => ({ ...p, [field]: status.state }));
        update();
        status.addEventListener('change', update);
        cleanups.push(() => status.removeEventListener('change', update));
      } catch {
        if (!cancelled) setInfo((p) => ({ ...p, [field]: 'not queryable' }));
      }
    };
    void watch({ name: 'camera', panTiltZoom: true }, 'ptzPermission');
    void watch({ name: 'camera' }, 'cameraPermission');

    return () => {
      cancelled = true;
      cleanups.forEach((fn) => fn());
    };
  }, []);

  return info;
}
