import { useMemo } from "react";
import qrcode from "qrcode-generator";

export function QrCode({ value, label, size = 144 }: { value: string; label: string; size?: number }) {
  const src = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(value);
    qr.make();
    return qr.createDataURL(5, 20);
  }, [value]);
  return <img className="p3d-qr" src={src} alt={label} width={size} height={size} />;
}
