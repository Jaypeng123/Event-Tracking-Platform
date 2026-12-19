'use client';

import { CARD_IDS, markerSvg, type CardKey } from '@/lib/markers';

export default function PrintCards() {
  return (
    <div className="print-page">
      <div className="print-toolbar no-print">
        <b>能量據點卡 A／B／C</b>
        <button className="btn" onClick={() => window.print()}>
          列印／存成 PDF
        </button>
        <span style={{ fontSize: 13 }}>每張一頁。貼在同一場地內、視線可及的固定位置（約胸口高度），避免強光反射。</span>
      </div>
      {(Object.keys(CARD_IDS) as CardKey[]).map((k) => (
        <div key={k} className="card-sheet">
          <h2>據點 {k}</h2>
          <div className="marker" dangerouslySetInnerHTML={{ __html: markerSvg(CARD_IDS[k]) }} />
          <span style={{ fontSize: '11pt', color: '#64748b' }}>光訊派對・能量據點</span>
        </div>
      ))}
    </div>
  );
}
