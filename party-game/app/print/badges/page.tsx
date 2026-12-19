import { Suspense } from 'react';
import PrintBadges from '@/components/PrintBadges';

export const metadata = { title: '列印徽章｜光訊派對' };

export default function Page() {
  return (
    <Suspense>
      <PrintBadges />
    </Suspense>
  );
}
