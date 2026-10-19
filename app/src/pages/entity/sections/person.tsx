// The person page: their department and email once (the email as a mail link), the agents and
// simulations that run for them, what they or their agents changed lately (by day, linked), and their
// qualifications only when they have some. Directory bookkeeping (Bingo id, sync time) is a footnote.

import { useMemo } from "react";
import { mirror, type Agent, type Person, type Qualification } from "../../../omega/data";
import type { Fact } from "../../../ui/human";
import { DateCell, RefTable, Section, type Col } from "../parts";
import { peopleChangeWatch } from "../records/links";
import { ownedWords, RecentWork, RunsFor, useOwnedAgents, useTally } from "../records/people";
import { shortDay } from "../records/text";
import { by, useRelated } from "./common";
import type { TypeModule } from "./types";

const qualCols: Col<Qualification>[] = [
  { label: "Skill", cell: (r) => r.skill },
  { label: "Granted", cell: (r) => <DateCell iso={r.granted_at} /> },
  { label: "Expires", cell: (r) => (r.expires_at ? <DateCell iso={r.expires_at} /> : "Never") },
];

function PersonSections({ row }: { row: Person }) {
  const quals = useRelated("qualifications", by.person, row.id);
  const agents = useOwnedAgents(row.id);
  const tally = useTally(row.id);
  const ids = useMemo(() => new Set(agents.map((a) => a.id)), [agents]);
  return (
    <>
      <RunsFor person={row} agents={agents} tally={tally} />
      <RecentWork person={row} agentIds={ids} />
      {quals.length > 0 && (
        <Section title="Qualifications" id="qualifications" count={quals.length}>
          <RefTable rows={quals} cols={qualCols} empty="" caption="Qualifications" />
        </Section>
      )}
    </>
  );
}

/** An obvious test account ("Zztest", "test+…@"), so it isn't mistaken for a colleague. */
export const isTestAccount = (p: Pick<Person, "name" | "email">) => /^zz|\btest\b|^test/i.test(p.name ?? "") || /^(zz|test)[^@]*@|\+test@/i.test(p.email ?? "");

const owned = (p: Person) => (mirror.rows("agents") as unknown as Agent[]).filter((a) => a.owner_person_id === p.id);

/** "Product Development. 8 simulations and 2 AI agents run for them." */
export function personLede(p: Pick<Person, "department" | "active" | "name" | "email">, agents: readonly Pick<Agent, "kind">[]): string | null {
  const parts = [
    isTestAccount(p) ? "A test account, not a person" : p.department ? `Works in ${p.department}` : "",
    p.active ? "" : "No longer in the company directory",
    agents.length ? `${ownedWords(agents)} ${agents.length === 1 ? "runs" : "run"} for them` : "",
  ].filter(Boolean);
  return parts.length ? `${parts.join(". ")}.` : null;
}

const SOURCES: Record<string, string> = { bingo: "the Bingo directory", sso: "their sign-in", hypergoose: "HyperGoose", seed: "demo data" };

function personFacts(p: Person): Fact[] {
  const from = SOURCES[p.source] ?? p.source;
  return [
    { key: "email", label: "Email", value: p.email ? <a href={`mailto:${p.email}`}>{p.email}</a> : null },
    { key: "department", label: "Department", value: p.department || null },
    { key: "directory", label: "Listed from", value: `${from}${p.synced_at ? `, last synced ${shortDay(p.synced_at)}` : ""}`, tier: "details" },
  ];
}

export const module: TypeModule<Person> = {
  Sections: PersonSections,
  title: (p) => p.name || p.email || null,
  lede: (p) => personLede(p, owned(p)),
  keyFields: ["email", "department"],
  hiddenFields: ["name", "source", "active", "bingo_id", "synced_at"],
  facts: personFacts,
  now: (p) => ({
    text: isTestAccount(p) ? "A test account, not a person" : p.department || "No department listed",
    badge: p.active ? null : { label: "Left", tone: "neutral", tip: "No longer in the company directory" },
  }),
  tip: "A person at Exowatt, from the company directory, and the agents and simulations that act for them.",
  nextStep: (p) => ({ label: "", more: [{ label: "Open in Activity", page: peopleChangeWatch(p.name || p.email) }] }),
};
