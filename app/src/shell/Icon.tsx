// Catalog and spaces name icons by their lucide name ("calendar-range"). Only the icons we use
// are imported, so the bundle doesn't carry all of lucide.
import {
  ArrowRightLeft, BookmarkMinus, Check, Columns2, Copy, Link, PanelLeft, PanelTop, Pencil, Pin, PinOff, RotateCcw, Settings, SquareX, X, Keyboard, Search,
  Activity, AppWindow, BookOpen, Bookmark, Bot, Box, Boxes, Cable, Calendar, CalendarRange, Cpu, ChartLine, Circle, ClipboardList, Cloud, Cuboid, Database, Factory, Flag,
  Folder, FlaskConical, Glasses, Globe, Gauge, Hammer, Heart, Kanban, LayoutDashboard, ListOrdered, Mail, Map,
  MapPinned, MessageSquare, Monitor, Moon, Network, Orbit, Rows3, Package, PackageCheck, PenTool, Plane, Plus, Receipt, Rocket, Route, ScanQrCode, Sheet, Shield, Stamp, Star, Sun,
  Truck, Wrench, Zap, Download, Trash2, Clapperboard, Film, type LucideIcon,
} from "lucide-react";

/** GitHub's mark (lucide dropped its brand icons). */
const GithubMark: LucideIcon = ((props: { size?: number | string; className?: string; strokeWidth?: number }) => (
  <svg width={props.size ?? 16} height={props.size ?? 16} viewBox="0 0 24 24" fill="currentColor" className={props.className} aria-hidden>
    <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.1.79-.25.79-.56v-2c-3.2.7-3.87-1.37-3.87-1.37-.52-1.33-1.28-1.68-1.28-1.68-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.19 1.76 1.19 1.03 1.76 2.69 1.25 3.35.96.1-.75.4-1.25.73-1.54-2.55-.29-5.23-1.28-5.23-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.78 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.41-2.69 5.38-5.25 5.67.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5z" />
  </svg>
)) as unknown as LucideIcon;

const ICONS: Record<string, LucideIcon> = {
  activity: Activity, "app-window": AppWindow, bot: Bot, box: Box, boxes: Boxes, cable: Cable, cpu: Cpu,
  "calendar-range": CalendarRange, "line-chart": ChartLine, "chart-line": ChartLine, circle: Circle,
  cuboid: Cuboid, factory: Factory, flag: Flag, folder: Folder, flask: FlaskConical, glasses: Glasses,
  globe: Globe, gauge: Gauge, hammer: Hammer, heart: Heart, "layout-dashboard": LayoutDashboard,
  "list-ordered": ListOrdered, map: Map, "map-pinned": MapPinned, monitor: Monitor, moon: Moon, rows: Rows3, network: Network, orbit: Orbit, package: Package, "package-check": PackageCheck,
  "pen-tool": PenTool, plane: Plane, receipt: Receipt, rocket: Rocket, route: Route, "scan-qr-code": ScanQrCode, sheet: Sheet, stamp: Stamp,
  star: Star, sun: Sun, truck: Truck, wrench: Wrench, zap: Zap, film: Film, clapperboard: Clapperboard,
  // bookmarks and web tabs
  "book-open": BookOpen, bookmark: Bookmark, calendar: Calendar, "clipboard-list": ClipboardList, cloud: Cloud, database: Database,
  github: GithubMark, kanban: Kanban, mail: Mail, "message-square": MessageSquare, plus: Plus, shield: Shield,
  // menus and commands
  pin: Pin, "pin-off": PinOff, link: Link, pencil: Pencil, copy: Copy, "columns-2": Columns2, "move-right": ArrowRightLeft, x: X, "x-square": SquareX,
  "bookmark-minus": BookmarkMinus, "rotate-ccw": RotateCcw, "panel-left": PanelLeft, "layout-panel-top": PanelTop, settings: Settings, check: Check,
  keyboard: Keyboard, search: Search, download: Download, edit: Pencil, trash: Trash2, "trash-2": Trash2,
};

/** Whether `name` draws its own icon (not the empty-circle fallback). */
export const hasIcon = (name: string) => Object.hasOwn(ICONS, name);

/** An icon's name in words, for the space dialog's buttons ("activity" → "Pulse"). */
const ICON_WORDS: Record<string, string> = {
  package: "Box", sun: "Sun", truck: "Truck", activity: "Pulse", bot: "Robot", folder: "Folder", flask: "Flask", factory: "Factory",
  rocket: "Rocket", flag: "Flag", globe: "Globe", zap: "Lightning", star: "Star", heart: "Heart", map: "Map", wrench: "Wrench", orbit: "Orbit",
};
export const iconLabel = (name: string) => ICON_WORDS[name] ?? name.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());

/** Icons offered when someone makes or edits a space. */
export const SPACE_ICONS = [
  "package", "sun", "truck", "activity", "bot", "folder", "flask", "factory", "rocket", "flag",
  "globe", "zap", "star", "heart", "map", "wrench",
];

export function Icon({ name, size = 16, className }: { name: string; size?: number; className?: string }) {
  const C = ICONS[name] ?? Circle;
  return <C size={size} strokeWidth={1.75} className={className} aria-hidden />;
}
