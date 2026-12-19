'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { BADGE_COUNT, badgeMarkerId, markerSvg } from '@/lib/markers';

/** 15 張編號不同的徽章；?show=n 以全螢幕顯示單張（給沒有印表機時用另一個螢幕展示） */
export default function PrintBadges() {
  const params = useSearchParams();
  const router = useRouter();
  const show = Number(params.get('show'));
  if (show >= 1 && show <= BADGE_COUNT) {
    const go = (n: number) => router.replace(`/print/badges?show=${((n - 1 + BADGE_COUNT) % BADGE_COUNT) + 1}`);
    return (
      <div className="show-screen">
        <div className="show-marker" dangerouslySetInnerHTML={{ __html: markerSvg(badgeMarkerId(show)) }} />
        <h2 style={{ margin: 0 }}>徽章 #{show}</h2>
        <div className="row no-print">
          <button className="btn" style={{ background: '#0f172a', color: '#fff' }} onClick={() => go(show - 1)}>
            ← 上一張
          </button>
          <button className="btn" style={{ background: '#0f172a', color: '#fff' }} onClick={() => go(show + 1)}>
            下一張 →
          </button>
          <Link className="btn" style={{ background: '#e2e8f0', color: '#0f172a' }} href="/print/badges">
            全部
          </Link>
        </div>
        <p style={{ fontSize: 12, color: '#475569', margin: 0 }}>請把螢幕亮度調高、避免反光；參賽者自己的手機用來掃描。</p>
      </div>
    );
  }
  return (
    <div className="print-page">
      <div className="print-toolbar no-print">
        <b>光標對戰徽章（15 張）</b>
        <button className="btn" onClick={() => window.print()}>
          列印／存成 PDF
        </button>
        <Link className="btn" href="/print/badges?show=1">
          用螢幕顯示
        </Link>
        <span style={{ fontSize: 13 }}>建議 A4、100% 比例列印，沿虛線剪下別在胸前或拿在手上。保持標記周圍白邊，不要折到。</span>
      </div>
      <div className="badge-grid">
        {Array.from({ length: BADGE_COUNT }, (_, i) => i + 1).map((n) => (
          <div key={n} className="badge-card">
            <div className="marker" dangerouslySetInnerHTML={{ __html: markerSvg(badgeMarkerId(n)) }} />
            <h3>徽章 #{n}</h3>
            <span style={{ fontSize: '9pt', color: '#64748b' }}>光訊派對・光標對戰</span>
          </div>
        ))}
      </div>
    </div>
  );
}
