import type { Metadata, Viewport } from 'next';
import './globals.css';
import ClientInit from '@/components/ClientInit';

export const metadata: Metadata = {
  title: '光訊派對｜手機連線派對遊戲',
  description: '用自己的手機加入房間，玩光標對戰、能量據點與 360° 訊號解碼。2～15 人。',
  icons: { icon: '/favicon.svg' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#0b1020',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-Hant-TW">
      <body>
        <ClientInit />
        {children}
      </body>
    </html>
  );
}
