import { Suspense } from 'react';
import ResumeScreen from '@/components/ResumeScreen';

export default function Page() {
  return (
    <Suspense>
      <ResumeScreen />
    </Suspense>
  );
}
