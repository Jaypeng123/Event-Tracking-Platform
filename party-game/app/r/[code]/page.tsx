import RoomScreen from '@/components/RoomScreen';

export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <RoomScreen code={code.replace(/\D/g, '').slice(0, 6)} />;
}
