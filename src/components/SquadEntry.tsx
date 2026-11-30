import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { usePracticeData } from "../lib/usePracticeData";
import { tallyByPlayer } from "../lib/aggregate";
import { compute, emptyTally } from "../lib/stats";
import { SHOT_LABELS, COUNTING_LABELS, COACHES, type ShotType, type CountingType } from "../lib/config";
import { logEvent, deleteEvent, upsertDrillResult, deleteDrillResult, setSquadWins, setSquadLosses, setSquadTies, getCoachShots, logCoachShot, type CoachShotRow } from "../lib/db";
import LiveEntryView, { type TilePlayer, type TransitionRow, type BoxScoreRow } from "./LiveEntryView";
import type { CourtShot } from "./Court";
import type { Tab } from "./LiveEntryView";

/**
 * All the live-entry wiring for ONE squad of a practice. Used by the analyst
 * screen (squad from URL) and the coach "take stats" mode (squad from a toggle).
 */
export default function SquadEntry({ practiceId, squadId, compact, shootaround }: { practiceId: string; squadId: string; compact?: boolean; shootaround?: boolean }) {
  const { bundle, events, drills, error, loading } = usePracticeData(practiceId);
  const { isManager, user } = useAuth();
  const [selected, setSelected] = useState("");
  const [tab, setTab] = useState<Tab>(shootaround ? "transition" : "live");
  const [undoStack, setUndoStack] = useState<number[]>([]);
  const [flash, setFlash] = useState("");

  // Live tiles show scrimmage pts/CP only (transition/thespian don't count).
  const tallies = useMemo(() => tallyByPlayer(events.filter((e) => e.segment === "live")), [events]);

  // Coaches' Transition 3s (separate table, never part of player/team stats).
  const [coachShots, setCoachShots] = useState<CoachShotRow[]>([]);
  useEffect(() => {
    let on = true;
    getCoachShots(practiceId).then((d) => on && setCoachShots(d)).catch(() => {});
    return () => { on = false; };
  }, [practiceId]);

  if (loading) return <p className="text-gray-500">Loading practice…</p>;
  if (error) return <p className="text-red-600">Error: {error}</p>;
  if (!bundle) return <p className="text-red-600">Practice not found.</p>;

  const squad = bundle.squads.find((s) => s.id === squadId);
  if (!squad) return <p className="text-red-600">Squad not found.</p>;

  // Managers may only enter the squad they claimed; coaches/admins aren't gated.
  // Shootarounds are coach-run on one team, so there's no claim to check.
  if (isManager && !shootaround && squad.claimed_by !== user?.id) {
    return (
      <div className="bg-white border rounded-lg p-5">
        <p className="font-semibold">This isn't your team to take stats for.</p>
        <p className="text-sm text-gray-600 mt-1">
          {squad.claimed_by ? `${squad.name} is being taken by ${squad.claimed_label ?? "another manager"}.` : `Claim a team first.`}
        </p>
        <Link to="/" className="inline-block mt-3 bg-garnet text-white px-4 py-2 rounded-lg font-semibold text-sm">← Pick my team</Link>
      </div>
    );
  }

  const wins = squad.wins ?? 0;
  const losses = squad.losses ?? 0;
  const ties = squad.ties ?? 0;
  const currentGame = wins + losses + ties + 1;

  const roster = bundle.roster
    // In a shootaround the whole roster is auto-added at creation, so drop
    // anyone deactivated since (e.g. last year's players no longer on the team).
    .filter((r) => r.squad_id === squadId && r.present && (!shootaround || r.players?.active !== false))
    .sort((a, b) => Number(a.jersey ?? 999) - Number(b.jersey ?? 999));

  const players: TilePlayer[] = roster.map((r) => {
    const c = compute(tallies.get(r.player_id) ?? emptyTally());
    return { playerId: r.player_id, jersey: r.jersey ?? "", name: r.players?.name ?? "—", pts: c.pts, casper: c.casper };
  });

  const squadShots: CourtShot[] = events
    .filter(
      (e) =>
        e.squad_id === squadId &&
        e.segment === "live" &&
        (e.game_index ?? 1) === currentGame &&
        e.shot_x != null &&
        e.shot_y != null &&
        (e.type === "atr" || e.type === "nonatr2" || e.type === "fg3"),
    )
    .map((e) => ({ x: e.shot_x as number, y: e.shot_y as number, made: !!e.made }));

  const segRows = (seg: string): TransitionRow[] =>
    roster.map((r) => {
      const ev = events.filter((e) => e.squad_id === squadId && e.segment === seg && e.player_id === r.player_id);
      const shots = ev.filter((e) => e.type === "fg3");
      return {
        player_id: r.player_id,
        jersey: r.jersey ?? "",
        name: r.players?.name ?? "—",
        made: shots.filter((e) => e.made).length,
        att: shots.length,
        to: ev.filter((e) => e.type === "to").length,
      };
    });
  const transitionRows = segRows("transition");
  const thespianRows = segRows("thespian");

  // Own-team box score: Fouls, total TO (live + drill), live & Thespian 3FG%,
  // Baylor% and FT% per player — shown under the entry tabs for the manager.
  const boxScore: BoxScoreRow[] = roster.map((r) => {
    const t = tallies.get(r.player_id) ?? emptyTally();
    const trans = transitionRows.find((x) => x.player_id === r.player_id);
    const thes = thespianRows.find((x) => x.player_id === r.player_id);
    const baylor = drills.find((d) => d.player_id === r.player_id && d.drill === "baylor");
    const ninety = drills.find((d) => d.player_id === r.player_id && d.drill === "ninetys");
    const ftDrill = drills.find((d) => d.player_id === r.player_id && d.drill === "ft");
    return {
      playerId: r.player_id,
      jersey: r.jersey ?? "",
      name: r.players?.name ?? "—",
      foul: t.foul,
      to: t.to + (trans?.to ?? 0) + (thes?.to ?? 0),
      live3: { m: t.fg3M, a: t.fg3A },
      trans3: { m: trans?.made ?? 0, a: trans?.att ?? 0 },
      thes3: { m: thes?.made ?? 0, a: thes?.att ?? 0 },
      baylorMakes: baylor ? Number(baylor.makes) : null,
      ninetyMakes: ninety ? Number(ninety.makes) : null,
      ftDrillMakes: ftDrill ? Number(ftDrill.makes) : null,
      ft: { m: t.ftM, a: t.ftA },
    };
  });

  // This squad's coaches (Grey/Garnet by name; all coaches in a shootaround),
  // with their Transition 3-pt line. Logged to the separate coach_shots table.
  const squadCoaches = squad.name === "Grey" || squad.name === "Garnet" ? COACHES.filter((c) => c.team === squad.name) : COACHES;
  const coachRows = squadCoaches.map((c) => {
    const s = coachShots.filter((x) => x.coach_key === c.key && x.segment === "transition");
    return { key: c.key, name: c.name, made: s.filter((x) => x.made).length, att: s.length };
  });
  async function onCoachShotHandler(coachKey: string, made: boolean) {
    try {
      await logCoachShot(coachKey, practiceId, "transition", made);
      setCoachShots(await getCoachShots(practiceId));
    } catch (e) {
      setFlash(`Error: ${(e as Error).message}`);
      setTimeout(() => setFlash(""), 1500);
    }
  }

  async function pushEvent(playerId: string, type: string, made: boolean | undefined, segment: string, shotX?: number, shotY?: number) {
    try {
      const row = await logEvent({ practice_id: practiceId, squad_id: squadId, player_id: playerId, segment, type, made, shot_x: shotX, shot_y: shotY, game_index: currentGame });
      setUndoStack((s) => [...s, (row as { id: number }).id]);
    } catch (err) {
      setFlash(`Error: ${(err as Error).message}`);
    }
  }

  async function log(type: string, made?: boolean, shotX?: number, shotY?: number) {
    if (!selected) {
      setFlash("Pick a player first");
      setTimeout(() => setFlash(""), 1200);
      return;
    }
    await pushEvent(selected, type, made, "live", shotX, shotY);
    const label = type in SHOT_LABELS ? `${SHOT_LABELS[type as ShotType]} ${made ? "✓" : "✗"}` : COUNTING_LABELS[type as CountingType];
    setFlash(label);
    setTimeout(() => setFlash(""), 900);
  }

  async function onTransition(playerId: string, made: boolean) {
    await pushEvent(playerId, "fg3", made, "transition");
  }
  async function onTransitionTO(playerId: string) {
    await pushEvent(playerId, "to", undefined, "transition");
  }
  async function onThespian(playerId: string, made: boolean) {
    await pushEvent(playerId, "fg3", made, "thespian");
  }
  async function onThespianTO(playerId: string) {
    await pushEvent(playerId, "to", undefined, "thespian");
  }

  async function undo() {
    const last = undoStack[undoStack.length - 1];
    if (last == null) return;
    setUndoStack((s) => s.slice(0, -1));
    try {
      await deleteEvent(last);
    } catch {
      /* realtime will reconcile */
    }
  }

  // The winning bench records the run. Log the validation FT (a live FT that
  // counts in FT% + Clutch FT%), then bank the result and mirror it to the
  // opponent: made FT = win here / loss there; miss = tie for both.
  async function onRecordResult(ftPlayerId: string, made: boolean) {
    const opp = bundle!.squads.find((s) => s.id !== squadId);
    try {
      await logEvent({ practice_id: practiceId, squad_id: squadId, player_id: ftPlayerId, segment: "live", type: "vft", made, game_index: currentGame });
      if (made) {
        await setSquadWins(squadId, wins + 1);
        if (opp) await setSquadLosses(opp.id, (opp.losses ?? 0) + 1);
      } else {
        await setSquadTies(squadId, ties + 1);
        if (opp) await setSquadTies(opp.id, (opp.ties ?? 0) + 1);
      }
    } catch (err) {
      setFlash(`Error: ${(err as Error).message}`);
    }
    setSelected("");
  }

  return (
    <LiveEntryView
      squadName={squad.name}
      squadColor={squad.color}
      compact={compact}
      tab={tab}
      setTab={setTab}
      players={players}
      selected={selected}
      setSelected={setSelected}
      selectedName={roster.find((r) => r.player_id === selected)?.players?.name}
      squadShots={squadShots}
      onLog={log}
      onUndo={undo}
      canUndo={undoStack.length > 0}
      flash={flash}
      wins={wins}
      losses={losses}
      ties={ties}
      onRecordResult={onRecordResult}
      transitionRows={transitionRows}
      onTransition={onTransition}
      onTransitionTO={onTransitionTO}
      thespianRows={thespianRows}
      onThespian={onThespian}
      onThespianTO={onThespianTO}
      drillPlayers={roster.map((r) => ({ player_id: r.player_id, jersey: r.jersey ?? "", name: r.players?.name ?? "—" }))}
      drills={drills}
      onDrillSave={(playerId, drill, makes, attempts) =>
        makes == null
          ? deleteDrillResult(practiceId, playerId, drill)
          : upsertDrillResult({ practice_id: practiceId, squad_id: squadId, player_id: playerId, drill, makes, attempts })
      }
      boxScore={boxScore}
      shootaround={shootaround}
      coachRows={coachRows}
      onCoachShot={onCoachShotHandler}
    />
  );
}
