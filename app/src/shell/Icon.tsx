// Catalog and spaces name icons by their lucide name ("calendar-range"). Only the icons we use
// are imported, so the bundle doesn't carry all of lucide.
import {
  Activity, AppWindow, Bot, Box, Boxes, CalendarRange, ChartLine, Circle, Cuboid, Factory, Flag,
  Folder, FlaskConical, Glasses, Globe, Gauge, Hammer, Heart, LayoutDashboard, ListOrdered, Map,
  MapPinned, Monitor, Moon, Network, Orbit, Rows3, Package, PackageCheck, PenTool, Plane, Receipt, Rocket, ScanQrCode, Sheet, Stamp, Star, Sun,
  Truck, Wrench, Zap, type LucideIcon,
} from "lucide-react";

const ICONS: Record<string, LucideIcon> = {
  activity: Activity, "app-window": AppWindow, bot: Bot, box: Box, boxes: Boxes,
  "calendar-range": CalendarRange, "line-chart": ChartLine, "chart-line": ChartLine, circle: Circle,
  cuboid: Cuboid, factory: Factory, flag: Flag, folder: Folder, flask: FlaskConical, glasses: Glasses,
  globe: Globe, gauge: Gauge, hammer: Hammer, heart: Heart, "layout-dashboard": LayoutDashboard,
  "list-ordered": ListOrdered, map: Map, "map-pinned": MapPinned, monitor: Monitor, moon: Moon, rows: Rows3, network: Network, orbit: Orbit, package: Package, "package-check": PackageCheck,
  "pen-tool": PenTool, plane: Plane, receipt: Receipt, rocket: Rocket, "scan-qr-code": ScanQrCode, sheet: Sheet, stamp: Stamp,
  star: Star, sun: Sun, truck: Truck, wrench: Wrench, zap: Zap,
};

/** Icons offered when someone makes or edits a space. */
export const SPACE_ICONS = [
  "package", "sun", "truck", "activity", "bot", "folder", "flask", "factory", "rocket", "flag",
  "globe", "zap", "star", "heart", "map", "wrench",
];

export function Icon({ name, size = 16, className }: { name: string; size?: number; className?: string }) {
  const C = ICONS[name] ?? Circle;
  return <C size={size} strokeWidth={1.75} className={className} aria-hidden />;
}
