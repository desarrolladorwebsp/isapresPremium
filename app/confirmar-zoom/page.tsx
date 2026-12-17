import Image from "next/image";
import { ConfirmAttendance } from "./confirm-attendance";

export const metadata = {
  title: "Confirmar asistencia a Zoom | Isapres Premium",
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
};

export default function ZoomConfirmationPage() {
  return (
    <main className="grid flex-1 place-items-center bg-[#f2f8f7] px-5 py-10 text-[#154B56]">
      <section className="w-full max-w-md rounded-2xl border-t-4 border-[#0F8D8E] bg-white p-7 text-center shadow-md sm:p-10">
        <Image src="/logo-isapres-premium.png" alt="Isapres Premium" width={180} height={48} className="mx-auto mb-8 h-auto" />
        <ConfirmAttendance />
      </section>
    </main>
  );
}
