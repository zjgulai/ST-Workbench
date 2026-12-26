import type { LucideIcon, LucideProps } from "lucide-react";

export {
  Activity,
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  BarChart3,
  BookOpen,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock,
  Command,
  Compass,
  CornerDownLeft,
  Database,
  Flame,
  Globe,
  HelpCircle,
  Info,
  Keyboard,
  Layers,
  ListChecks,
  LogOut,
  Maximize2,
  Menu,
  MessagesSquare,
  Minimize2,
  Moon,
  Package,
  PenLine,
  Radar,
  RefreshCw,
  Rows3,
  Search,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Target,
  Telescope,
  TrendingUp,
  User,
  X,
  Zap,
} from "lucide-react";

export const ICON_STROKE_WIDTH = 1.75;

type IconProps = Omit<LucideProps, "ref" | "strokeWidth"> & {
  icon: LucideIcon;
};

/**
 * DT-8 unified linear icon wrapper: every business icon uses 1.75px stroke
 * and pairs with an explicit text label (or an aria-label on icon buttons).
 */
export function Icon({
  icon: LucideComponent,
  size = 16,
  strokeLinecap = "round",
  strokeLinejoin = "round",
  ...rest
}: IconProps) {
  return (
    <LucideComponent
      size={size}
      strokeWidth={ICON_STROKE_WIDTH}
      strokeLinecap={strokeLinecap}
      strokeLinejoin={strokeLinejoin}
      aria-hidden="true"
      {...rest}
    />
  );
}
