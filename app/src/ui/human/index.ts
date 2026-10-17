// The shared human UI layer: plain-English vocabulary, code explanations, formatters, event sentences
// and the components that use them. Rules: ~/exowatt/reports/2026-10-16-omegastar-human-ux/HUMAN-UI.md.
// Styles: styles/human.css (h-* classes), loaded once from main.tsx.

export { cleanLabel, explainCode, looksLikeCode, measureLabel, parseSimNote, revWords, scenarioInfo, shortenCodes, stepLabel, stepParts, type CodeInfo, type CodeKind, type SimNote, type StepLabelOpts, type StepParts } from "./codes";
export {
  accuracy, agentName, cellTime, count, day, dayTime, describeActor, deviceName, duration, initialsOf, isBotAccount, isSimulated, isTestAccount, num, personName, plural, quantity, scenarioName, scenarioOf, seconds, span, timeOfDay, when, workerName, yesNo,
  type ActorInput, type ActorKind, type ActorText, type WhenOpts, type WhenText,
} from "./format";
export { checkName, enumWords, fieldLabel, fieldTier, fieldWord, guessTone, kindWord, SIM_KEYS, skillName, statusCount, statusWord, term, valueText, words, type FieldWord, type StatusWord, type TermDef, type Tier, type Tone, type ValueText } from "./vocab";
export { changeText, eventSentence, foldByAction, groupBursts, recordEvent, sameActor, type EventBurst, type EventInput, type EventText, type RecordEventContext } from "./events";
export { Code, EntityTitle, Empty, ErrorNote, EventLine, Facts, factsFrom, Lede, middle, NextStep, RecordTitle, Section, SimBadge, Status, Term, When, Who, type CodeProps, type DataAttrs, type EntityTitleProps, type Fact, type FactsProps, type SectionProps, type StatusProps } from "./components";
export { Tip } from "./Tip";
export { MenuButton, type MenuButtonProps, type MenuItemDef } from "./menu";
export { codeOf, humanTitle, type TitleContext } from "./titles";
export {
  appWhere, bytes, collapseRepeats, displayName, distinctUnitNames, emsSiteName, distinctCount, errorText, fileKind, historyTitle, humanError, isFuture, isMac, isProducerNote, keys, length, lengthUnit, liveColumns, machineLabel, mass, measureValue, nameScenario, noteText, placeLabel, placeWords, platformWord, recordTitle, relText, siteName, stockText, summarize, unitName, unitOf, unitSeries, unitsAndRuns, unitSymbol, untitled, varyingColumns,
  type ErrorAction, type ErrorWords, type LengthUnit, type Repeats, type StockText,
} from "./helpers";
export {
  Callout, Capped, ConfirmDialog, CopyButton, EmbedState, FileCard, IconButton, InlineConfirm, kindIcon, LivePill, MoreDetails, Named, NoMatches, NotApplicable, NotYet, Person, Problem, Qty, RowLink, rowLinkProps, SavedNote, Segmented, SimNotice,
  type EmbedStatus, type ProblemProps, type SegmentOption,
} from "./more";
