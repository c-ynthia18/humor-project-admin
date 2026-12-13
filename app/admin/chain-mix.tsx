"use client";

import { useEffect, useState, type CSSProperties } from "react";
import styles from "./chain-mix.module.css";

type Chain = { id: string; name: string; is_active: boolean; has_steps: boolean; weight: number };
const endpoint = "/api/admin/chain-mix";
const chainColors = ["#435020", "#788642", "#536d58", "#937649", "#969b65", "#69705a"];
const standardColor = "#ddd2b7";
const canRoute = (chain: Chain) => chain.is_active && chain.has_steps;
const outlineButton = "whitespace-nowrap rounded-full border border-[#b7b49a] px-3 py-1.5 text-xs font-semibold text-[#435020] transition-colors hover:border-[#68764d] hover:bg-[#eae7d5] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#68764d] disabled:opacity-50";

async function fetchChains(signal?: AbortSignal): Promise<Chain[]> {
  const response = await fetch(endpoint, { cache: "no-store", signal });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "Could not load prompt chains.");
  return result.chains;
}

export default function ChainMix() {
  const [chains, setChains] = useState<Chain[]>([]);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetchChains(controller.signal).then(setChains)
      .catch(error => { if (!controller.signal.aborted) setError(error.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);

  const weightFor = (chain: Chain, values = draft) => values[chain.id] ?? String(chain.weight);
  const configured = chains.reduce((sum, chain) => sum + Number(weightFor(chain)), 0);
  const active = chains.reduce((sum, chain) => sum + (canRoute(chain) ? Number(weightFor(chain)) : 0), 0);
  const standard = Math.max(0, 100 - active);
  const segments = [
    ...chains.flatMap((chain, index) => {
      const weight = Number(weightFor(chain));
      return canRoute(chain) && weight > 0
        ? [{ id: chain.id, name: chain.name, weight, color: chainColors[index % chainColors.length] }]
        : [];
    }),
    { id: "standard", name: "Standard generator", weight: standard, color: standardColor },
  ];

  function changeWeight(chain: Chain, input: string) {
    setDraft(current => {
      const otherWeights = chains.reduce((sum, other) =>
        sum + (other.id === chain.id ? 0 : Number(weightFor(other, current))), 0);
      const value = Number(input);
      if (!Number.isFinite(value)) return current;
      const limit = canRoute(chain) ? Math.max(0, 100 - otherWeights) : 0;
      return { ...current, [chain.id]: input === "" ? "" : String(Math.min(limit, Math.max(0, Math.trunc(value)))) };
    });
  }

  async function refresh() {
    setLoading(true);
    setError("");
    setMessage("");
    try { setChains(await fetchChains()); setDraft({}); }
    catch (error) { setError(error instanceof Error ? error.message : "Could not load prompt chains."); }
    finally { setLoading(false); }
  }

  async function save() {
    const weights = chains.filter(chain => Number(weightFor(chain)) !== chain.weight)
      .map(chain => ({ id: chain.id, weight: Number(weightFor(chain)) }));
    if (!weights.length) return;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(endpoint, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ weights }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Could not save the weights.");
      setChains(await fetchChains());
      setDraft({});
      setMessage("Consumer generation weights saved.");
    } catch (error) { setError(error instanceof Error ? error.message : "Could not save the weights."); }
    finally { setSaving(false); }
  }

  return <div className="mb-6 rounded-2xl bg-[#f1e8d7] p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="text-base font-bold tracking-tight text-[#34451b]">Consumer generation weights</h4>
      <button type="button" className={outlineButton} disabled={saving || loading} onClick={() => void refresh()}>Refresh chains</button>
    </div>
    {error && <p role="alert" className="my-2 text-sm text-red-900">{error}</p>}
    {message && <p role="status" className="my-2 text-sm">{message}</p>}
    {loading ? <p className="mt-3 text-sm">Loading chains…</p> : chains.length ? <form className="mt-4 space-y-4" onSubmit={event => { event.preventDefault(); void save(); }}>
      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h5 className="text-sm font-semibold">Generation distribution</h5>
          <p aria-live="polite" className="rounded-full bg-[#e1e6cd] px-2.5 py-1 text-xs font-semibold text-[#435020] tabular-nums">
            {Math.max(0, 100 - configured)}% left to assign
            {configured > active && <> · {configured - active}% paused</>}
          </p>
        </div>
        <div aria-hidden="true" className="flex h-2 gap-px overflow-hidden rounded-full bg-[#e8dfcb]">
          {segments.filter(segment => segment.weight > 0).map(segment => <span key={segment.id} title={segment.name + " " + segment.weight + "%"}
            className="basis-0 transition-[flex-grow] duration-150 motion-reduce:transition-none" style={{ flexGrow: segment.weight, backgroundColor: segment.color }} />)}
        </div>
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#52603d]">
          {segments.map(segment =>
            <li key={segment.id} className="inline-flex items-center gap-1.5 break-words">
              <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: segment.color }} />
              <span className="min-w-0">{segment.name} <strong className="tabular-nums">{segment.weight}%</strong></span>
            </li>)}
        </ul>
      </div>
      <ul className="space-y-1">{chains.map((chain, index) => {
        const eligible = canRoute(chain);
        const weight = Number(weightFor(chain));
        const color = chainColors[index % chainColors.length];
        const sliderId = "chain-weight-" + chain.id;
        return <li key={chain.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 py-1.5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
              <label htmlFor={sliderId} className="min-w-0 font-semibold break-words">
                {chain.name}{!chain.is_active ? " (inactive)" : !chain.has_steps ? " (add steps in Promptsmith)" : ""}
              </label>
              <span className="font-semibold text-[#52603d] tabular-nums">{weight}%</span>
            </div>
            <input id={sliderId} type="range" min={0} max={100} step={1} value={weight}
              aria-valuetext={weight + "%"} disabled={saving || !eligible}
              onChange={event => changeWeight(chain, event.currentTarget.value)}
              className={styles.slider} style={{ "--slider-fill": weight + "%", "--slider-color": color } as CSSProperties} />
          </div>
          {eligible ? <button type="button" className={outlineButton} disabled={saving}
            onClick={() => setDraft(Object.fromEntries(chains.map(option => [option.id, option.id === chain.id ? "100" : "0"])))}>Use 100%</button>
            : weight > 0 && <button type="button" className={outlineButton} disabled={saving}
              onClick={() => changeWeight(chain, "0")}>Clear weight</button>}
        </li>;
      })}</ul>
      <button type="submit" className="rounded-full bg-[#435020] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#526332] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#68764d] disabled:opacity-50"
        disabled={saving || configured > 100 || chains.every(chain => Number(weightFor(chain)) === chain.weight)}>{saving ? "Saving…" : "Save weights"}</button>
    </form> : !error && <p className="mt-3 text-sm">Create or enable a prompt chain in Promptsmith to configure its weight.</p>}
  </div>;
}
