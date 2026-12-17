import MeetRoom from "@/components/MeetRoom";

export default async function RoomPage({
  params,
}: {
  params: Promise<{ roomId: string }>;
}) {
  const { roomId } = await params;
  return <MeetRoom roomId={decodeURIComponent(roomId)} />;
}
