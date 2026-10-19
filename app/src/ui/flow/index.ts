// The flow kit: the declutter pass's shared page parts (processes and lifetimes, badges over sentences).
// Rules and page patterns: ~/exowatt/reports/2026-10-19-omegastar-declutter/DESIGN.md. Styles: ./flow.css (f-*).
import "./flow.css";

export { Badge, MixBadges, Sim, StatusBadge, toneOf, type BadgeProps, type Mix, type Tone } from "./Badge";
export { InfoTip, MAX_ACTIONS, MAX_BADGES, PageHeader, type PageHeaderProps } from "./PageHeader";
export { StageStrip, stageName, stageParam, type Stage, type StageStripProps } from "./StageStrip";
export { Group, GroupedList, GroupHead, Groups, Row, Rows, type GroupDef, type GroupProps, type GroupedListProps, type ListRow, type RowProps } from "./GroupedList";
export { KpiTiles, MAX_KPIS, type Kpi } from "./KpiTiles";
export { lifeStates, Lifetime, P3_LIFE, type LifeStage, type LifeState, type LifetimeProps } from "./Lifetime";
export { Section, type SectionProps } from "./Section";
export { Empty, ErrorLine } from "./Lines";
export { DeeperLinks, OtherApps, type DeeperLink, type OtherApp } from "./Links";
export { Columns, FlowPage, Panel } from "./Page";
export { groupBy, mixOf, type GroupSpec } from "./group";
export { Meter, type MeterProps } from "./Meter";
export { LiveStatus, type LiveState, type LiveStatusProps } from "./LiveStatus";
export { fmtCount, fmtValue } from "./util";
