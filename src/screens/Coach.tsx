import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { usePracticeData } from "../lib/usePracticeData";
import { tallyByPlayer, tallyBySquad } from "../lib/aggregate";
import { compute, emptyTally, addTally, pct, type RawTally } from "../lib/stats";
import { GRADE_SCALE, STRENGTH_COLOR, SHOOTING_DRILLS } from "../lib/config";
import { setGrade, setLiftGrade, finishPractice, setSquadWins, setSquadLosses, setSquadTies, setTiebreakWinner, updateSquad, setPlayerSquad, setPlayerPresent, updatePractice } from "../lib/db";
import { practiceWinner, teamShootPcts } from "../lib/practiceOutcome";

// Shootaround shooting: team "elite / strong / below" thresholds per drill, used
// to color-code how we're shooting (see the coach's shooting-goal discussion).
const SHOOT_TARGETS: Record<string, { elite: number; strong: number; label: string }> = {
  trans: { elite: 0.4, strong: 0.35, label: "Transition 3s" },
  thes: { elite: 0.4, strong: 0.35, label: "Thespian 3s" },
  baylor: { elite: 0.65, strong: 0.6, label: "Baylor" },
  ninety: { elite: 0.74, strong: 0.66, label: "90 Seconds" },
  ft: { elite: 0.8, strong: 0.73, label: "Free Throws" },
};
type ShootTier = "elite" | "strong" | "below" | "none";
function shootTier(key: string, v: number | null): ShootTier {
  if (v == null) return "none";
  const t = SHOOT_TARGETS[key];
  if (!t) return "none";
  return v >= t.elite ? "elite" : v >= t.strong ? "strong" : "below";
}
const TIER_BG: Record<ShootTier, string> = { elite: "#dcfce7", strong: "#fef9c3", below: "#fee2e2", none: "#f8fafc" };
const TIER_FG: Record<ShootTier, string> = { elite: "#15803d", strong: "#a16207", below: "#b91c1c", none: "#9ca3af" };
const pctStr = (v: number | null) => (v == null ? "–" : `${Math.round(v * 100)}%`);
const DRILL_DENOM = (k: string) => SHOOTING_DRILLS.find((d) => d.key === k)?.denominator ?? 1;

export default function Coach() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { bundle, events, drills, error, loading, reload } = usePracticeData(id);
  const [copied, setCopied] = useState("");
  const [actErr, setActErr] = useState("");
  const [tiebreakPrompt, setTiebreakPrompt] = useState(false);

  // Run a write then reload so the UI reflects it immediately (don't rely on realtime).
  async function run(fn: () => Promise<void>) {
    try {
      setActErr("");
      await fn();
      await reload();
    } catch (e) {
      setActErr((e as Error).message);
    }
  }

  // Transition/Thespian are separate shooting drills — their 3s don't count
  // toward team/player stats, so the live tallies use live scrimmage events only.
  const playEvents = useMemo(() => events.filter((e) => e.segment === "live"), [events]);
  const playerTallies = useMemo(() => tallyByPlayer(playEvents), [playEvents]);
  const squadTallies = useMemo(() => tallyBySquad(playEvents), [playEvents]);
  // Turnovers logged during transition/thespian add to the TO counts (only).
  const drillTOByPlayer = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of events) if (e.segment !== "live" && e.type === "to") m.set(e.player_id, (m.get(e.player_id) ?? 0) + 1);
    return m;
  }, [events]);
  const drillTOBySquad = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of events) if (e.segment !== "live" && e.type === "to") m.set(e.squad_id, (m.get(e.squad_id) ?? 0) + 1);
    return m;
  }, [events]);

  if (loading) return <p className="text-gray-500">Loading practice…</p>;
  if (error) return <p className="text-red-600">Error: {error}</p>;
  if (!bundle) return <p className="text-red-600">Practice not found.</p>;

  // ---- Shootaround: shooting-only coach view (no scrimmage / Casper / W-L) ----
  if (bundle.practice.session_type === "shootaround") {
    const squadId = bundle.squads[0]?.id;
    // Only this season's roster: a shootaround auto-adds the whole roster at
    // creation, so players deactivated afterward (e.g. last year's graduates)
    // could linger in roster_entries. Hide anyone no longer on the team.
    const saRoster = bundle.roster.filter((r) => r.players?.active !== false);
    const shooters = saRoster.filter((r) => r.present);
    const seg = (pid: string | null, s: string) => {
      const e = events.filter((x) => (pid == null || x.player_id === pid) && x.segment === s && x.type === "fg3");
      return { m: e.filter((x) => x.made).length, a: e.length };
    };
    const segPct = (x: { m: number; a: number }) => (x.a ? x.m / x.a : null);
    const drillTeam = (k: string) => {
      const rs = drills.filter((d) => d.drill === k);
      if (!rs.length) return { pct: null as number | null, sub: "—" };
      const avg = rs.reduce((a, d) => a + Number(d.makes), 0) / rs.length;
      return { pct: avg / DRILL_DENOM(k), sub: `avg ${avg.toFixed(1)} / ${DRILL_DENOM(k)}` };
    };
    const drillPlayer = (pid: string, k: string) => {
      const d = drills.find((x) => x.player_id === pid && x.drill === k);
      return d ? Number(d.makes) / DRILL_DENOM(k) : null;
    };
    const trans = seg(null, "transition");
    const thes = seg(null, "thespian");
    const bay = drillTeam("baylor");
    const nin = drillTeam("ninetys");
    const ft = drillTeam("ft");
    const copyShootLink = async () => {
      try { await navigator.clipboard.writeText(`${window.location.origin}/shootaround/${id}`); } catch { /* blocked */ }
      setCopied("sa");
      setTimeout(() => setCopied(""), 1500);
    };
    const finishShootaround = () =>
      run(async () => {
        await finishPractice(id, new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }));
        navigate("/shootarounds");
      });

    return (
      <div>
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h1 className="text-2xl headline-bold text-garnet">Shootaround · {bundle.practice.practice_date}</h1>
          <div className="flex items-center gap-3">
            <Link to={`/practice/${id}/edit`} className="text-sm border border-garnet text-garnet rounded px-3 py-1.5 font-semibold">✎ Edit stats</Link>
            <span className="text-sm text-gray-500">{shooters.length} shooting</span>
          </div>
        </div>

        {/* team shooting — color-coded by how we're shooting as a team */}
        <div className="mt-4 bg-white border rounded-lg p-4">
          <h2 className="font-bold text-garnet mb-3">Team Shooting</h2>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <ShootTile label="Transition 3s" pct={segPct(trans)} sub={`${trans.m}-${trans.a}`} tierKey="trans" />
            <ShootTile label="Thespian 3s" pct={segPct(thes)} sub={`${thes.m}-${thes.a}`} tierKey="thes" />
            <ShootTile label="Baylor" pct={bay.pct} sub={bay.sub} tierKey="baylor" />
            <ShootTile label="90 Seconds" pct={nin.pct} sub={nin.sub} tierKey="ninety" />
            <ShootTile label="Free Throws" pct={ft.pct} sub={ft.sub} tierKey="ft" />
          </div>
          <div className="mt-3 flex items-center gap-3 text-xs text-gray-500">
            <span className="flex items-center gap-1"><span className="w-3 h-3 rounded" style={{ background: TIER_BG.elite }} /> Elite</span>
            <span className="flex items-center gap-1"><span className="w-3 h-3 rounded" style={{ background: TIER_BG.strong }} /> Strong</span>
            <span className="flex items-center gap-1"><span className="w-3 h-3 rounded" style={{ background: TIER_BG.below }} /> Below</span>
          </div>
        </div>

        {/* attendance — choose who's here */}
        <div className="mt-5 bg-white border rounded-lg p-3">
          <h2 className="font-semibold text-sm text-gray-600 mb-2">Who's here — tap to toggle ({shooters.length} shooting)</h2>
          <div className="flex flex-wrap gap-2">
            {saRoster
              .slice()
              .sort((a, b) => Number(a.jersey ?? 999) - Number(b.jersey ?? 999))
              .map((r) => {
                const on = r.present;
                return (
                  <button
                    key={r.player_id}
                    onClick={() => run(() => setPlayerPresent(id, r.player_id, !on))}
                    className={`rounded-full border px-3 py-1.5 text-sm font-medium ${on ? "bg-garnet text-white border-garnet" : "bg-white text-gray-400 border-gray-300 line-through"}`}
                    title={on ? "Here — tap to mark out" : "Out — tap to mark here"}
                  >
                    <span className="opacity-70">#{r.jersey}</span> {r.players?.name ?? "—"}
                  </button>
                );
              })}
          </div>
        </div>

        {/* take-stats link */}
        <div className="mt-5 bg-white border rounded-lg p-3 flex items-center justify-between gap-3 flex-wrap">
          <h2 className="font-semibold text-sm text-gray-600">Shooting entry (one screen, whole team)</h2>
          <div className="flex items-center gap-2 flex-wrap">
            {squadId && <code className="text-xs bg-gray-100 rounded px-2 py-1 truncate max-w-xs">/shootaround/{id}</code>}
            <button onClick={copyShootLink} className="text-sm border rounded px-3 py-1.5 font-medium">{copied === "sa" ? "Copied!" : "Copy link"}</button>
            <Link to={`/shootaround/${id}`} className="bg-navy text-white px-4 py-2 rounded-lg font-semibold text-sm whitespace-nowrap">Take shooting stats →</Link>
          </div>
        </div>
        {actErr && <p className="mt-2 text-red-600 text-sm">Could not save: {actErr}</p>}

        {/* per-player shooting */}
        <div className="mt-5 bg-white border rounded-lg overflow-hidden">
          <div className="px-3 py-2 font-bold text-white text-sm uppercase bg-navy">Player Shooting</div>
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="text-left text-gray-500 border-b">
                  <th className="p-2">#</th><th className="p-2">Player</th>
                  <th className="p-2 text-center">Trans 3s</th><th className="p-2 text-center">Thes 3s</th>
                  <th className="p-2 text-center">Baylor</th><th className="p-2 text-center">90s</th><th className="p-2 text-center">FT</th>
                </tr>
              </thead>
              <tbody>
                {shooters
                  .sort((a, b) => Number(a.jersey ?? 999) - Number(b.jersey ?? 999))
                  .map((r) => (
                    <tr key={r.player_id} className="border-b last:border-0">
                      <td className="p-2 text-gray-500">{r.jersey}</td>
                      <td className="p-2 font-medium whitespace-nowrap">{r.players?.name ?? "—"}</td>
                      <ShootCell pct={segPct(seg(r.player_id, "transition"))} tierKey="trans" />
                      <ShootCell pct={segPct(seg(r.player_id, "thespian"))} tierKey="thes" />
                      <ShootCell pct={drillPlayer(r.player_id, "baylor")} tierKey="baylor" />
                      <ShootCell pct={drillPlayer(r.player_id, "ninetys")} tierKey="ninety" />
                      <ShootCell pct={drillPlayer(r.player_id, "ft")} tierKey="ft" />
                    </tr>
                  ))}
                {shooters.length === 0 && <tr><td colSpan={7} className="p-3 text-gray-400">No players.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>

        <div className="mt-6">
          <button onClick={finishShootaround} className="bg-navy text-white px-5 py-3 rounded-lg font-semibold">
            {bundle.practice.status === "finished" ? "Done" : "Finish shootaround"}
          </button>
          <Link to="/shootarounds" className="ml-3 text-sm text-garnet font-medium">All shootarounds →</Link>
        </div>
      </div>
    );
  }

  // Team totals follow where each stat was earned (the event's squad), so a
  // player moved mid-practice splits correctly between both teams.
  const squadTally = (squadId: string): RawTally => squadTallies.get(squadId) ?? emptyTally();

  const combined = bundle.squads.reduce((acc, s) => addTally(acc, squadTally(s.id)), emptyTally());

  // Practice winner via the tiebreaker cascade (more wins → Transition% →
  // Thespian% → Baylor% → FT% → coach's dead-even pick).
  const sideOf = (s: (typeof bundle.squads)[number]) => ({
    id: s.id,
    wins: s.wins ?? 0,
    pcts: teamShootPcts(
      events.filter((e) => e.squad_id === s.id),
      drills.filter((d) => d.squad_id === s.id).map((d) => ({ drill: d.drill, makes: Number(d.makes) })),
    ),
  });
  const [sqA, sqB] = bundle.squads;
  const winnerInfo = sqA && sqB
    ? practiceWinner(sideOf(sqA), sideOf(sqB), bundle.practice.tiebreak_winner_squad_id)
    : { winnerId: sqA?.id ?? null, reason: "wins" as const, reasonLabel: "Wins" };
  const winnerName = winnerInfo.winnerId ? bundle.squads.find((s) => s.id === winnerInfo.winnerId)?.name ?? null : null;

  // Two squads scrimmage each other, so a win for one is a loss for the other.
  // Mirror every W/L change to the opposing squad to keep the record consistent.
  const other = (squadId: string) => bundle!.squads.find((s) => s.id !== squadId);

  async function adjustWins(squadId: string, delta: number) {
    const me = bundle!.squads.find((s) => s.id === squadId);
    if (!me) return;
    const newWins = Math.max(0, (me.wins ?? 0) + delta);
    const applied = newWins - (me.wins ?? 0); // 0 if flooring at zero blocked it
    await setSquadWins(squadId, newWins);
    const opp = other(squadId);
    if (opp && applied !== 0) await setSquadLosses(opp.id, Math.max(0, (opp.losses ?? 0) + applied));
  }

  async function adjustLosses(squadId: string, delta: number) {
    const me = bundle!.squads.find((s) => s.id === squadId);
    if (!me) return;
    const newLosses = Math.max(0, (me.losses ?? 0) + delta);
    const applied = newLosses - (me.losses ?? 0);
    await setSquadLosses(squadId, newLosses);
    const opp = other(squadId);
    if (opp && applied !== 0) await setSquadWins(opp.id, Math.max(0, (opp.wins ?? 0) + applied));
  }

  // A tie (missed validation FT) belongs to both squads, so adjust both together.
  async function adjustTies(delta: number) {
    for (const s of bundle!.squads) await setSquadTies(s.id, Math.max(0, (s.ties ?? 0) + delta));
  }

  async function finishWith(winnerId: string | null) {
    await run(async () => {
      if (winnerId) await setTiebreakWinner(id, winnerId);
      await finishPractice(id, new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }));
      navigate(`/practice/${id}/report`);
    });
  }

  // Only two teams (Grey/Garnet) — swap relabels each squad to the other
  // (name + color). Players/stats stay with their squad, just the label flips.
  async function swapTeams() {
    const [a, b] = bundle!.squads;
    if (!a || !b) return;
    await updateSquad(a.id, { name: b.name, color: b.color });
    await updateSquad(b.id, { name: a.name, color: a.color });
  }

  async function copyLink(squadId: string) {
    const url = `${window.location.origin}/practice/${id}/squad/${squadId}`;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      /* clipboard may be blocked; url still shown */
    }
    setCopied(squadId);
    setTimeout(() => setCopied(""), 1500);
  }

  const present = bundle.roster.filter((r) => r.present && r.squad_id != null).length;

  return (
    <div>
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h1 className="text-2xl headline-bold text-garnet">Coach view · {bundle.practice.practice_date}</h1>
        <div className="flex items-center gap-3">
          <Link to={`/practice/${id}/edit`} className="text-sm border border-garnet text-garnet rounded px-3 py-1.5 font-semibold">✎ Edit stats</Link>
          <span className="text-sm text-gray-500">{present}/{bundle.roster.length} present</span>
        </div>
      </div>

      {/* summary cards */}
      <div className="mt-4 grid sm:grid-cols-3 gap-3">
        {bundle.squads.map((s) => {
          const t = squadTally(s.id);
          return <SummaryCard key={s.id} name={s.name} color={s.color} t={t} c={compute(t)} toCount={t.to + (drillTOBySquad.get(s.id) ?? 0)} record={{ w: s.wins ?? 0, l: s.losses ?? 0, ties: s.ties ?? 0 }} />;
        })}
        <SummaryCard name="Combined" color="#00142D" t={combined} c={compute(combined)} toCount={combined.to + [...drillTOBySquad.values()].reduce((a, b) => a + b, 0)} wide={bundle.squads.length < 2} />
      </div>

      {/* device links + coach take-stats */}
      <div className="mt-5 bg-white border rounded-lg p-3">
        <div className="flex items-center justify-between gap-3 flex-wrap mb-2">
          <h2 className="font-semibold text-sm text-gray-600">Analyst device links (open one per squad)</h2>
          <div className="flex items-center gap-2 flex-wrap">
            <button onClick={() => run(swapTeams)} className="border rounded px-3 py-2 font-semibold text-sm whitespace-nowrap">
              Swap Grey ↔ Garnet
            </button>
            <Link to={`/practice/${id}/entry`} className="bg-navy text-white px-4 py-2 rounded-lg font-semibold text-sm whitespace-nowrap">
              Take stats (both squads) →
            </Link>
          </div>
        </div>
        <div className="grid sm:grid-cols-2 gap-2">
          {bundle.squads.map((s) => (
            <div key={s.id} className="flex items-center gap-2">
              <span
                className="w-6 h-6 rounded border flex-shrink-0"
                style={{ background: s.color }}
                title={`${s.name} color`}
              />
              <span className="font-semibold text-sm w-20 truncate uppercase" style={{ color: s.color }}>{s.name}</span>
              <code className="text-xs bg-gray-100 rounded px-2 py-1 flex-1 truncate">/practice/{id}/squad/{s.id}</code>
              <button onClick={() => copyLink(s.id)} className="text-sm text-white rounded px-3 py-1" style={{ background: s.color }}>
                {copied === s.id ? "Copied!" : "Copy"}
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* scrimmage record */}
      <div className="mt-5 bg-white border rounded-lg p-3">
        <h2 className="font-semibold text-sm text-gray-600 mb-2">Live-play record (set by analysts; adjust if needed)</h2>
        <div className="flex flex-wrap gap-6">
          {bundle.squads.map((s) => (
            <div key={s.id} className="flex items-center gap-3">
              <span className="font-bold w-20 truncate uppercase" style={{ color: s.color }}>{s.name}</span>
              <div className="flex items-center gap-1">
                <span className="text-xs text-gray-400 w-3">W</span>
                <button onClick={() => run(() => adjustWins(s.id, -1))} className="w-7 h-7 rounded border leading-none">−</button>
                <span className="text-lg font-black w-6 text-center">{s.wins ?? 0}</span>
                <button onClick={() => run(() => adjustWins(s.id, +1))} className="w-7 h-7 rounded bg-garnet text-white leading-none">+</button>
              </div>
              <div className="flex items-center gap-1">
                <span className="text-xs text-gray-400 w-3">L</span>
                <button onClick={() => run(() => adjustLosses(s.id, -1))} className="w-7 h-7 rounded border leading-none">−</button>
                <span className="text-lg font-black w-6 text-center">{s.losses ?? 0}</span>
                <button onClick={() => run(() => adjustLosses(s.id, +1))} className="w-7 h-7 rounded bg-navy text-white leading-none">+</button>
              </div>
            </div>
          ))}
          {/* ties are shared by both squads (missed validation FT) */}
          <div className="flex items-center gap-1">
            <span className="text-xs text-gray-400">Ties</span>
            <button onClick={() => run(() => adjustTies(-1))} className="w-7 h-7 rounded border leading-none">−</button>
            <span className="text-lg font-black w-6 text-center">{bundle.squads[0]?.ties ?? 0}</span>
            <button onClick={() => run(() => adjustTies(+1))} className="w-7 h-7 rounded border leading-none">+</button>
          </div>
          <span className="text-sm text-gray-500 self-center">
            Winner of the day:{" "}
            <b>{winnerName ?? "Dead-even — pick at Finish"}</b>
            {winnerName && winnerInfo.reason !== "wins" && <span className="text-gray-400"> (on {winnerInfo.reasonLabel})</span>}
          </span>
        </div>
      </div>

      {/* grade + player of the day */}
      <div className="mt-5 bg-white border rounded-lg p-3 flex flex-wrap items-end gap-6">
        <div>
          <h2 className="font-semibold text-sm text-gray-600 mb-2">Practice grade</h2>
          <div className="flex flex-wrap gap-2">
            {[5, 4, 3, 2, 1].map((g) => (
              <button
                key={g}
                onClick={() => run(() => setGrade(id, g))}
                className={`px-3 py-2 rounded border text-sm ${bundle.practice.grade === g ? "bg-garnet text-white" : "bg-white"}`}
              >
                <b>{g}</b> {GRADE_SCALE[g].label}
              </button>
            ))}
          </div>
        </div>
        <div>
          <h2 className="font-semibold text-sm text-gray-600 mb-2">Strength / Lift grade</h2>
          <div className="flex flex-wrap gap-2">
            {[5, 4, 3, 2, 1].map((g) => {
              const on = bundle.practice.lift_grade === g;
              return (
                <button
                  key={g}
                  onClick={() => run(() => setLiftGrade(id, on ? null : g))}
                  className={`px-3 py-2 rounded border text-sm ${on ? "text-white" : "bg-white"}`}
                  style={on ? { background: STRENGTH_COLOR, borderColor: STRENGTH_COLOR } : undefined}
                >
                  <b>{g}</b> {GRADE_SCALE[g].label}
                </button>
              );
            })}
          </div>
        </div>
        <div>
          <h2 className="font-semibold text-sm text-gray-600 mb-2">Player of the Day</h2>
          <select
            value={bundle.practice.player_of_day ?? ""}
            onChange={(e) => run(() => updatePractice(id, { player_of_day: e.target.value || null }))}
            className="border rounded px-3 py-2 text-sm min-w-48"
          >
            <option value="">— none —</option>
            {bundle.roster
              .filter((r) => r.present)
              .sort((a, b) => Number(a.jersey ?? 999) - Number(b.jersey ?? 999))
              .map((r) => (
                <option key={r.player_id} value={r.player_id}>
                  #{r.jersey} {r.players?.name}
                </option>
              ))}
          </select>
        </div>
      </div>
      {actErr && <p className="mt-2 text-red-600 text-sm">Could not save: {actErr}</p>}

      {/* live per-player tables */}
      <div className="mt-5 grid lg:grid-cols-2 gap-4">
        {bundle.squads.map((s) => {
          const target = bundle.squads.find((x) => x.id !== s.id) ?? null;
          return (
            <SquadTable
              key={s.id}
              name={s.name}
              color={s.color}
              moveToName={target?.name}
              onMove={target ? (playerId) => run(() => setPlayerSquad(id, playerId, target.id)) : undefined}
              rows={bundle.roster
                .filter((r) => r.squad_id === s.id && r.present)
                .map((r) => {
                  const t = playerTallies.get(r.player_id) ?? emptyTally();
                  return { playerId: r.player_id, name: r.players?.name ?? "—", jersey: r.jersey, t, c: compute(t), toCount: t.to + (drillTOByPlayer.get(r.player_id) ?? 0) };
                })}
            />
          );
        })}
      </div>

      <div className="mt-6">
        <button
          onClick={() => {
            // Only prompt when the cascade truly can't decide (dead-even on wins
            // and all four tiebreakers). Otherwise finish straight away.
            if (winnerInfo.winnerId == null) setTiebreakPrompt(true);
            else finishWith(null);
          }}
          className="bg-navy text-white px-5 py-3 rounded-lg font-semibold"
        >
          {bundle.practice.status === "finished" ? "Re-finish (update time)" : "Finish practice"}
        </button>
        <Link to={`/practice/${id}/report`} className="ml-3 bg-garnet text-white px-5 py-3 rounded-lg font-semibold">
          View report →
        </Link>
        {tiebreakPrompt && (
          <div className="mt-3 bg-amber-50 border border-amber-300 rounded-lg p-3">
            <div className="text-sm font-semibold mb-2">
              Teams are dead-even (wins and all tiebreakers). Pick the practice winner:
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {bundle.squads.map((s) => (
                <button
                  key={s.id}
                  onClick={() => { setTiebreakPrompt(false); finishWith(s.id); }}
                  className="text-white rounded px-4 py-2 font-semibold text-sm"
                  style={{ background: s.color }}
                >
                  {s.name} wins
                </button>
              ))}
              <button onClick={() => setTiebreakPrompt(false)} className="text-sm text-gray-500 px-2">cancel</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function SummaryCard({ name, color, t, c, toCount, record, wide }: { name: string; color: string; t: RawTally; c: ReturnType<typeof compute>; toCount?: number; record?: { w: number; l: number; ties: number }; wide?: boolean }) {
  return (
    <div className={`rounded-lg p-3 text-white ${wide ? "sm:col-span-3" : ""}`} style={{ background: color }}>
      <div className="font-bold tracking-wide uppercase">{name}</div>
      <div className="mt-1 flex gap-4">
        <Stat label="PPP" value={c.ppp.toFixed(2)} />
        <Stat label="PTS" value={String(c.pts)} />
        <Stat label="POSS" value={c.poss.toFixed(0)} />
        <Stat label="eFG%" value={pct(c.efg)} />
        <Stat label="TO" value={String(toCount ?? t.to)} />
        <Stat label="Casper" value={String(c.casper)} />
        {record && <Stat label="W" value={String(record.w)} />}
        {record && <Stat label="L" value={String(record.l)} />}
        {record && record.ties > 0 && <Stat label="T" value={String(record.ties)} />}
      </div>
    </div>
  );
}
function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-lg font-black leading-none">{value}</div>
      <div className="text-[10px] uppercase opacity-80">{label}</div>
    </div>
  );
}

// A color-coded team shooting tile for the shootaround coach view.
function ShootTile({ label, pct, sub, tierKey }: { label: string; pct: number | null; sub: string; tierKey: string }) {
  const tier = shootTier(tierKey, pct);
  return (
    <div className="rounded-lg p-3 text-center border" style={{ background: TIER_BG[tier], borderColor: `${TIER_FG[tier]}33` }}>
      <div className="text-[11px] uppercase tracking-wide text-gray-500">{label}</div>
      <div className="text-3xl font-black mt-0.5" style={{ color: TIER_FG[tier] }}>{pctStr(pct)}</div>
      <div className="text-[11px] text-gray-500 mt-0.5">{sub}</div>
    </div>
  );
}

// A color-coded per-player shooting cell.
function ShootCell({ pct, tierKey }: { pct: number | null; tierKey: string }) {
  const tier = shootTier(tierKey, pct);
  return (
    <td className="p-2 text-center font-semibold" style={{ color: TIER_FG[tier], background: pct == null ? undefined : TIER_BG[tier] }}>
      {pctStr(pct)}
    </td>
  );
}

function SquadTable({
  name,
  color,
  rows,
  moveToName,
  onMove,
}: {
  name: string;
  color: string;
  rows: { playerId: string; name: string; jersey: string | null; t: RawTally; c: ReturnType<typeof compute>; toCount: number }[];
  moveToName?: string;
  onMove?: (playerId: string) => void;
}) {
  return (
    <div className="bg-white border rounded-lg overflow-hidden">
      <div className="px-3 py-2 font-bold text-white text-sm uppercase" style={{ background: color }}>{name}</div>
      <table className="min-w-full text-sm">
        <thead>
          <tr className="text-left text-gray-500 border-b">
            <th className="p-2">#</th><th className="p-2">Player</th><th className="p-2">3FG%</th>
            <th className="p-2">eFG%</th><th className="p-2">TO</th><th className="p-2">Reb</th><th className="p-2">CP</th>
            {onMove && <th className="p-2"></th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b last:border-0">
              <td className="p-2 text-gray-500">{r.jersey}</td>
              <td className="p-2">{r.name}</td>
              <td className="p-2">{pct(r.t.fg3A > 0 ? r.t.fg3M / r.t.fg3A : 0)}</td>
              <td className="p-2">{pct(r.c.efg)}</td>
              <td className="p-2">{r.toCount}</td>
              <td className="p-2">{r.t.or + r.t.dr}</td>
              <td className="p-2 font-semibold">{r.c.casper}</td>
              {onMove && (
                <td className="p-2 text-right">
                  <button
                    onClick={() => onMove(r.playerId)}
                    className="text-xs border rounded px-2 py-0.5 whitespace-nowrap hover:bg-gray-50"
                    title={`Move ${r.name} to ${moveToName}`}
                  >
                    → {moveToName}
                  </button>
                </td>
              )}
            </tr>
          ))}
          {rows.length === 0 && <tr><td colSpan={onMove ? 8 : 7} className="p-3 text-gray-400">No players.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
