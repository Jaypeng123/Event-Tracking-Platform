'use client';

import { useEffect } from 'react';
import { unlockAudio } from '@/lib/feedback';

/** 第一次觸控時解鎖音效（瀏覽器要求使用者操作後才能播放） */
export default function ClientInit() {
  useEffect(() => {
    const unlock = () => unlockAudio();
    window.addEventListener('pointerdown', unlock, { passive: true });
    return () => window.removeEventListener('pointerdown', unlock);
  }, []);
  return null;
}
