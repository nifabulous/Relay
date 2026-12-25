import { useSearchParams, Link } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import * as simpleIcons from "simple-icons";
import { CommandSearch } from "./search/CommandSearch";
import { apiKeys } from "../../api/queryKeys";
import { apiRequest } from "../../api/client";
import { LookupResponseSchema, SchemesResponseSchema, InternationalSchemesResponseSchema, SSIResponseSchema } from "../../api/schemas";
import type { LookupResponse, SchemesResponse, InternationalSchemesResponse } from "../../api/schemas";
import { AsyncRegion } from "../../design-system/AsyncRegion";
import { Button } from "../../design-system/Button";
import { RelaySelect } from "../../design-system/behavior/RelaySelect";
import type { AsyncStatus } from "../../design-system/types";
import type { ApiProblem } from "../../api/problem";
import { groupByCurrency } from "./ssiGrouping";
import { SettlementInstructions } from "./SettlementInstructions";
import { SchemeTabs } from "./SchemeTabs";
import { SchemeDetails } from "./SchemeDetails";
import { SchemeTable } from "./SchemeTable";
import { requestBankDirectory } from "./search/bankSearch";
import type { BankSearchResponse } from "./search/bankSearch";
import { SCHEME_TAB_ORDER, DEFAULT_SCHEME_TAB_ID } from "./schemeCatalog";
import { buildSchemeContext } from "../tutor/tutorContext";
import { usePublishTutorContext } from "../tutor/tutorSurfaceStore";
import { Icon } from "../../design-system/coss/icon";
import "../../design-system/landing-scope.css";
import "./ExplorePage.css";
import "../learn/labs/LabContent.css";

export function ExplorePage() {
  const [searchParams] = useSearchParams();
  const query = searchParams.get("q") ?? "";

  return (
    <div className="surface-landing explore">
      <div className="explore__header">
        <h1>Explore</h1>
        <p className="measure">Search banks by name or BIC, corridors, payment schemes, glossary terms, lessons, and tools.</p>
      </div>

      <CommandSearch initialQuery={query} />

      {/* Quick categories */}
      <div className="explore__categories">
        <Link to="/explore/atlas" className="explore__category">
          <span className="explore__category-label">Correspondent Atlas</span>
          <span className="explore__category-sub">See who reaches whom across the collected SSI network</span>
        </Link>
        <Link to="/explore/ssi-quality" className="explore__category">
          <span className="explore__category-label">SSI data quality</span>
          <span className="explore__category-sub">Monitor source freshness and settlement readiness</span>
        </Link>
        <Link to="/explore/banks" className="explore__category">
          <span className="explore__category-label">Bank Directory</span>
          <span className="explore__category-sub">Browse and look up banks by BIC</span>
        </Link>
        <Link to="/explore/schemes" className="explore__category">
          <span className="explore__category-label">Payment Schemes</span>
          <span className="explore__category-sub">Compare rails: Faster Payments, SEPA, Fedwire, CHAPS</span>
        </Link>
        <Link to="/explore/glossary" className="explore__category">
          <span className="explore__category-label">Glossary</span>
          <span className="explore__category-sub">Payment terminology reference</span>
        </Link>
      </div>
    </div>
  );
}

// ─── Bank Directory ──────────────────────────────────────

/** Example BICs shown in the Bank Directory's pre-search guidance. */
const EXAMPLE_BICS = ["GTBINGLAXXX", "MASHAEADXXX", "CTCBHKHHXXX"];

const COUNTRY_NAMES: Record<string, string> = {
  AE: "United Arab Emirates",
  AU: "Australia",
  CA: "Canada",
  DE: "Germany",
  ES: "Spain",
  FR: "France",
  GB: "United Kingdom",
  IN: "India",
  JP: "Japan",
  NG: "Nigeria",
  US: "United States",
};

function bankMonogram(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "BK";
  return words.slice(0, 2).map((word) => word[0]).join("").toUpperCase();
}

function directoryCountry(code: string) {
  return COUNTRY_NAMES[code.toUpperCase()] ?? code.toUpperCase();
}

const BANK_MARKS: Record<string, string> = {
  HSBCGB22XXX: simpleIcons.siHsbc.path,
  CHASUS33XXX: simpleIcons.siChase.path,
  DEUTDEFFXXX: simpleIcons.siDeutschebank.path,
  BOFAUS3NXXX: simpleIcons.siBankofamerica.path,
  PNBPUS33XXX: simpleIcons.siWellsfargo.path,
  BARCGB22XXX: simpleIcons.siBarclays.path,
  COBADEFFXXX: simpleIcons.siCommerzbank.path,
  HDFCINBBXXX: simpleIcons.siHdfcbank.path,
  ICICINBBXXX: simpleIcons.siIcicibank.path,
  AXISINBBXXX: simpleIcons.siAxisbank.path,
};

function bankMark(bic: string) {
  return BANK_MARKS[bic.toUpperCase()];
}

const BIC_PATTERN = /^[A-Z]{4}[A-Z]{2}[A-Z\d]{2}(?:[A-Z\d]{3})?$/i;

export function BankDirectoryPage() {
  const [bic, setBic] = useState("");
  const [settledBic, setSettledBic] = useState("");
  const [searchBic, setSearchBic] = useState<string | null>(null);
  const [market, setMarket] = useState("all");
  const [capability, setCapability] = useState<"all" | "swift" | "local">("all");
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [directoryPage, setDirectoryPage] = useState(1);

  const query = useQuery({
    queryKey: searchBic ? apiKeys.lookup(searchBic) : ["lookup", "idle"],
    queryFn: () => apiRequest<LookupResponse>(`/api/lookup?bic=${encodeURIComponent(searchBic!)}`, undefined, LookupResponseSchema),
    enabled: searchBic !== null,
  });

  const isExactLookup = searchBic !== null;
  const directoryFilters = {
    q: settledBic,
    country: market,
    capability,
    verified: verifiedOnly || undefined,
    limit: 10,
    offset: (directoryPage - 1) * 10,
  };

  const directory = useQuery({
    queryKey: apiKeys.bankDirectory(directoryFilters),
    queryFn: () => requestBankDirectory(directoryFilters),
    enabled: !isExactLookup,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });

  // TanStack drops placeholderData once a query settles into an error state, so
  // keep the last successful directory response here to render as stale results.
  const [lastDirectoryResult, setLastDirectoryResult] = useState<BankSearchResponse>();
  useEffect(() => {
    if (directory.data) {
      setLastDirectoryResult(directory.data);
    }
  }, [directory.data]);
  const directoryResult = directory.data ?? lastDirectoryResult;

  // Inline settlement summary: fetch SSI in parallel with the lookup so the
  // result card can show the bank's settlement currencies at a glance.
  const ssi = useQuery({
    queryKey: searchBic ? apiKeys.ssi(searchBic, "") : ["ssi", "idle"],
    queryFn: () =>
      apiRequest(`/api/ssi?bic=${encodeURIComponent(searchBic!)}`, undefined, SSIResponseSchema),
    enabled: searchBic !== null,
  });

  const currencyGroups = groupByCurrency(ssi.data?.instructions ?? []);

  let status: AsyncStatus = "idle";
  if (searchBic === null) status = "idle";
  else if (query.isLoading) status = "loading";
  else if (query.isError) status = "error";
  else if (query.data) status = query.data.found ? "success" : "empty";

  const rows = directoryResult?.results ?? [];
  const rowCount = directoryResult?.total ?? 0;
  const directoryPageSize = 10;
  const directoryPageCount = Math.max(1, Math.ceil(rowCount / directoryPageSize));
  const currentDirectoryPage = Math.min(directoryPage, directoryPageCount);
  const directoryStart = rowCount === 0 ? 0 : (currentDirectoryPage - 1) * directoryPageSize + 1;
  const directoryEnd = Math.min(currentDirectoryPage * directoryPageSize, rowCount);

  return (
    <div className="surface-landing explore bank-directory">
      <div className="explore__header">
        <h1>Bank directory</h1>
        <p className="measure">Browse the complete routing directory by market and capability.</p>
      </div>

      <form
        className="bank-directory__search"
        onSubmit={(e) => {
          e.preventDefault();
          const value = bic.trim();
          if (value && BIC_PATTERN.test(value)) {
            setSearchBic(value.toUpperCase());
          } else if (searchBic !== null) {
            setSearchBic(null);
          }
          setSettledBic(value);
          setDirectoryPage(1);
        }}
      >
        <svg className="bank-directory__search-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-4-4" />
        </svg>
        <input
          type="text"
          className="bank-directory__search-input"
          placeholder="Search by name or BIC…"
          value={bic}
          onChange={(e) => {
            setBic(e.target.value);
            if (searchBic !== null) setSearchBic(null);
            setSettledBic(e.target.value.trim());
            setDirectoryPage(1);
          }}
          aria-label="Search bank name or BIC"
          aria-describedby="bank-directory-search-help"
          maxLength={80}
        />
        <Button type="submit" variant="secondary" className="bank-directory__search-submit">Look up</Button>
      </form>
      <div className="bank-directory__search-guidance">
        <p id="bank-directory-search-help">Type a bank name to filter the directory, or enter an 8 or 11 character BIC to open its full record.</p>
        {searchBic === null && (
          <div className="explore__examples">
            <span className="bank-directory__guidance-label">Try:</span>
            {EXAMPLE_BICS.map((example) => (
              <button
                key={example}
                type="button"
                className="explore__example"
                onClick={() => { setBic(example); setSearchBic(example); }}
              >
                <span className="mono">{example}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {!isExactLookup && (
        <div className="bank-directory__status" aria-live="polite">
          {directory.isFetching && !directory.data ? "Loading institutions…" : `${rowCount} institutions`}
        </div>
      )}

      <div className="bank-directory__filters" aria-label="Bank directory filters">
        <RelaySelect
          ariaLabel="Filter by market"
          value={market}
          onValueChange={(value) => { setMarket(value); setDirectoryPage(1); }}
          triggerClassName="bank-directory__select"
          options={[
            { value: "all", label: "Market: All" },
            { value: "GB", label: "Market: United Kingdom" },
            { value: "US", label: "Market: United States" },
            { value: "DE", label: "Market: Germany" },
            { value: "JP", label: "Market: Japan" },
            { value: "IN", label: "Market: India" },
            { value: "ES", label: "Market: Spain" },
          ]}
        />
        <RelaySelect
          ariaLabel="Filter by capability"
          value={capability}
          onValueChange={(value) => {
            if (value === "all" || value === "swift" || value === "local") {
              setCapability(value);
              setDirectoryPage(1);
            }
          }}
          triggerClassName="bank-directory__select"
          options={[
            { value: "all", label: "Capability: All" },
            { value: "swift", label: "Capability: SWIFT" },
            { value: "local", label: "Capability: Local" },
          ]}
        />
        <button
          type="button"
          className={[
            "bank-directory__filter-toggle",
            verifiedOnly && "bank-directory__filter-toggle--active",
          ].filter(Boolean).join(" ")}
          aria-pressed={verifiedOnly}
          onClick={() => { setVerifiedOnly((checked) => !checked); setDirectoryPage(1); }}
        >
          <Icon name="checkCircle" size={15} aria-hidden="true" />
          Verified only
        </button>
      </div>

      {!isExactLookup && directory.isError && (
        <div className="bank-directory__error" role="alert">
          <p>
            {directoryResult
              ? "The bank directory could not be refreshed. Showing your last results."
              : "The bank directory could not be loaded."}
          </p>
          <Button type="button" variant="secondary" onClick={() => directory.refetch()}>
            Retry directory
          </Button>
        </div>
      )}

      {!isExactLookup && (!directory.isError || Boolean(directoryResult)) && (
        <section
          className="bank-directory__table-card"
          aria-labelledby="bank-directory-results-heading"
          aria-busy={directory.isFetching}
          data-pending={directory.isFetching ? "true" : undefined}
        >
          <h2 id="bank-directory-results-heading" className="sr-only">Bank directory results</h2>
          <div className="bank-directory__table-scroll">
            <table className="bank-directory__table">
              <thead>
                <tr>
                  <th scope="col">Institution</th>
                  <th scope="col">BIC</th>
                  <th scope="col">Country</th>
                  <th scope="col">Capabilities</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr
                    key={row.bic}
                    className="bank-directory__clickable-row"
                  >
                    <td data-label="Institution">
                      <Link className="bank-directory__institution" to={`/explore/banks/${encodeURIComponent(row.bic)}`} aria-label={`Open ${row.bank_name} details`}>
                        <span className="bank-directory__logo" aria-hidden="true">
                          {(() => {
                            const mark = bankMark(row.bic);
                            return mark
                              ? <svg viewBox="0 0 24 24" role="presentation"><path d={mark} /></svg>
                              : bankMonogram(row.bank_name);
                          })()}
                        </span>
                        <span>{row.bank_name}</span>
                      </Link>
                    </td>
                    <td data-label="BIC" className="mono bank-directory__bic">{row.bic}</td>
                    <td data-label="Country">{directoryCountry(row.country_code)}</td>
                    <td data-label="Capabilities">
                      <span className={["bank-directory__capability", row.capability === "local" && "bank-directory__capability--domestic"].filter(Boolean).join(" ")}>
                        <span className="bank-directory__capability-icon" aria-hidden="true">{row.capability === "local" ? "–" : "✓"}</span>
                        {row.capability === "local" ? "Local" : "SWIFT"}
                      </span>
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && !directory.isFetching && !directory.isError && (
                  <tr>
                    <td colSpan={4} className="bank-directory__no-results">No institutions match these filters. Clear a filter or try another name or BIC.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <footer className="bank-directory__pagination">
            <span aria-live="polite">Showing {directoryStart}–{directoryEnd} of {rowCount}</span>
            <div className="bank-directory__pagination-actions">
              <button type="button" className="bank-directory__page-button" aria-label="Previous page" disabled={currentDirectoryPage <= 1} onClick={() => setDirectoryPage((page) => Math.max(1, page - 1))}>‹</button>
              <button type="button" className="bank-directory__page-button" aria-label="Next page" disabled={currentDirectoryPage >= directoryPageCount} onClick={() => setDirectoryPage((page) => Math.min(directoryPageCount, page + 1))}>›</button>
            </div>
          </footer>
        </section>
      )}

      {searchBic && (
        <div className="explore__bank-result">
          <AsyncRegion
            status={status}
            loadingLabel="Looking up bank"
            emptyMessage={`No bank found for BIC: ${searchBic}`}
            emptyActionLabel="Try another BIC"
            onEmptyAction={() => { setSearchBic(null); setBic(""); }}
            error={query.error as ApiProblem | null}
            onRetry={() => query.refetch()}
          >
            {query.data?.bank && (
              <div className="bank-detail">
                <h2 className="bank-detail__name">{query.data.bank.bank_name}</h2>
                <dl className="bank-detail__grid">
                  <dt>BIC</dt>
                  <dd className="mono">{query.data.bank.bic}</dd>
                  {query.data.bank.country_code && (
                    <>
                      <dt>Country</dt>
                      <dd className="mono">{query.data.bank.country_code}</dd>
                    </>
                  )}
                  {query.data.bank.city && (
                    <>
                      <dt>City</dt>
                      <dd>{query.data.bank.city}</dd>
                    </>
                  )}
                </dl>

                {/* Settlement details inline — the search result is the
                    answer, no click-through required. */}
                {ssi.isError && (
                  <div className="bank-ssi__error" role="alert">
                    <p>
                      Published settlement instructions could not be loaded for this bank.
                    </p>
                    <button
                      type="button"
                      className="relay-btn relay-btn--secondary"
                      onClick={() => ssi.refetch()}
                    >
                      Retry settlement instructions
                    </button>
                  </div>
                )}
                {ssi.isLoading && (
                  <div className="bank-ssi__loading" role="status" aria-label="Loading settlement instructions">
                    Loading published settlement instructions…
                  </div>
                )}
                {ssi.data && !ssi.isError && (
                  <SettlementInstructions
                    groups={currencyGroups}
                    disclaimer={ssi.data.disclaimer}
                  />
                )}

                <div className="bank-detail__actions">
                  <Link
                    to={`/operate/prepare?bic=${encodeURIComponent(query.data.bank.bic)}`}
                    className="relay-btn relay-btn--primary"
                  >
                    Prepare a payment
                  </Link>
                </div>
              </div>
            )}
          </AsyncRegion>
        </div>
      )}
    </div>
  );
}

// ─── Payment Schemes ─────────────────────────────────────

export function SchemesPage() {
  const [activeTabId, setActiveTabId] = useState(DEFAULT_SCHEME_TAB_ID);

  const activeTab =
    SCHEME_TAB_ORDER.find((tab) => tab.id === activeTabId) ?? SCHEME_TAB_ORDER[0];
  const isInternational = activeTab.lookupCode === null;

  const currencyQuery = useQuery({
    queryKey: activeTab.lookupCode
      ? apiKeys.schemes(activeTab.lookupCode)
      : ["schemes", "idle"],
    enabled: !isInternational,
    queryFn: () =>
      apiRequest<SchemesResponse>(
        `/api/schemes?currency=${encodeURIComponent(activeTab.lookupCode as string)}`,
        undefined,
        SchemesResponseSchema,
      ),
  });

  // The whole-catalogue rail exists only for the International / SWIFT tab;
  // it must not fire for any domestic tab.
  const internationalQuery = useQuery({
    queryKey: apiKeys.internationalSchemes,
    enabled: isInternational,
    queryFn: () =>
      apiRequest<InternationalSchemesResponse>(
        "/api/schemes/international",
        undefined,
        InternationalSchemesResponseSchema,
      ),
  });

  const query = isInternational ? internationalQuery : currencyQuery;

  // Switching tabs re-keys the query, so `query.data` belongs to the ACTIVE
  // tab only — the previous tab's rows can never leak into the new tab.
  let status: AsyncStatus;
  if (query.isLoading) status = "loading";
  else if (query.isError) status = "error";
  else if (query.data) {
    status =
      isInternational || (query.data as SchemesResponse).schemes.length > 0
        ? "success"
        : "empty";
  } else {
    status = "loading";
  }

  const international =
    isInternational && query.data
      ? (query.data as InternationalSchemesResponse)
      : null;
  const domesticSchemes =
    !isInternational && query.data
      ? (query.data as SchemesResponse).schemes
      : [];

  /*
   * The currency alone reaches every rail document the backend holds for it,
   * so one publish per tab covers all of them — no need to name each rail.
   * The international tab has no currency, so it stays on the scheme surface
   * and the tutor answers from the SWIFT/correspondent documents.
   */
  usePublishTutorContext(
    isInternational
      ? { surface: "scheme" }
      : buildSchemeContext({
          currency: String(activeTab.lookupCode ?? ""),
          summary:
            domesticSchemes.length > 0
              ? `Rails shown: ${domesticSchemes.map((scheme) => scheme.name).join(", ")}.`
              : undefined,
        }),
  );

  return (
    <div className="surface-landing explore schemes-page">
      <div className="explore__header">
        <h1>Payment Schemes</h1>
        <p className="measure">Compare domestic payment rails by speed, cost, and limits. Educational reference — always check the operator's current rules.</p>
      </div>

      <SchemeTabs
        tabs={SCHEME_TAB_ORDER}
        label="Payment schemes"
        activeId={activeTabId}
        onChange={setActiveTabId}
        renderPanel={(tab) => (
          <AsyncRegion
            status={status}
            loadingLabel="Loading schemes"
            emptyMessage={`No scheme data for ${tab.label}.`}
            error={query.error as ApiProblem | null}
            onRetry={() => query.refetch()}
          >
            {international ? (
              <>
                <SchemeTable schemes={[international]} />
                <SchemeDetails scheme={international} scopeLabel="International / SWIFT" />
              </>
            ) : (
              <>
                <SchemeTable schemes={domesticSchemes} />
                {domesticSchemes.map((scheme) => (
                  <SchemeDetails key={scheme.name} scheme={scheme} />
                ))}
              </>
            )}
          </AsyncRegion>
        )}
      />
    </div>
  );
}

// ─── Glossary ────────────────────────────────────────────

import { GLOSSARY_TERMS } from "./search/searchIndex";

const GLOSSARY_GROUPS = [
  { id: "identifiers", label: "Identifiers", terms: ["BIC", "SWIFT code", "IBAN", "MOD-97"] },
  {
    id: "correspondent-banking",
    label: "Correspondent banking",
    terms: ["Nostro", "Vostro", "Correspondent bank", "Intermediary bank", "SSI"],
  },
  { id: "tracking-messaging", label: "Tracking & messaging", terms: ["UETR", "gpi", "MT103", "pacs.008"] },
] as const;

const GLOSSARY_RELATED: Record<string, string[]> = {
  BIC: ["SWIFT code", "IBAN"],
  "SWIFT code": ["BIC", "UETR"],
  IBAN: ["MOD-97", "BIC"],
  "MOD-97": ["IBAN"],
  Nostro: ["Vostro", "Correspondent bank"],
  Vostro: ["Nostro", "Correspondent bank"],
  "Correspondent bank": ["Intermediary bank", "SSI"],
  "Intermediary bank": ["Correspondent bank", "SSI"],
  SSI: ["Nostro", "Vostro"],
  UETR: ["gpi", "MT103"],
  gpi: ["UETR", "MT103"],
  MT103: ["pacs.008", "UETR"],
  "pacs.008": ["MT103", "gpi"],
};

const RECENTLY_VIEWED_TERMS = ["BIC", "IBAN", "STP"];
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

export function GlossaryPage() {
  const [searchParams] = useSearchParams();
  const highlightTerm = searchParams.get("term");
  const [filter, setFilter] = useState("");
  const [activeLetter, setActiveLetter] = useState("C");

  const filtered = GLOSSARY_TERMS.filter(([term, def]) => {
    if (!filter) return true;
    const q = filter.toLowerCase();
    return term.toLowerCase().includes(q) || def.toLowerCase().includes(q);
  });

  const termsByName = new Map<string, [string, string]>(GLOSSARY_TERMS.map((entry) => [entry[0], entry]));
  const groupedTerms = GLOSSARY_GROUPS.map((group) => ({
    ...group,
    entries: group.terms
      .map((term) => termsByName.get(term))
      .filter((entry): entry is [string, string] => Boolean(entry && filtered.includes(entry))),
  })).filter((group) => group.entries.length > 0);
  const groupedTermNames = new Set<string>(GLOSSARY_GROUPS.flatMap((group) => group.terms));
  const otherEntries = filtered.filter(([term]) => !groupedTermNames.has(term));

  const letterTargets = new Map<string, string>();
  filtered.forEach(([term]) => {
    const letter = term.charAt(0).toUpperCase();
    if (!letterTargets.has(letter)) letterTargets.set(letter, `glossary-term-${term.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`);
  });

  const renderEntry = ([term, def]: [string, string]) => {
    const related = (GLOSSARY_RELATED[term] ?? []).filter((relatedTerm) => termsByName.has(relatedTerm));
    const termId = `glossary-term-${term.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
    return (
    <div
      key={term}
      id={termId}
      className={[
        "glossary-entry",
        highlightTerm?.toLowerCase() === term.toLowerCase() && "glossary-entry--highlighted",
      ].filter(Boolean).join(" ")}
    >
      <dt className="glossary-entry__term" data-part-of-speech="noun">{term}</dt>
      <dd className="glossary-entry__def">
        {def}
        {related.length > 0 && (
          <div className="glossary-entry__related" aria-label={`Related terms for ${term}`}>
            {related.map((relatedTerm) => (
              <Link
                key={relatedTerm}
                className="glossary-entry__chip"
                to={`/explore/glossary?term=${encodeURIComponent(relatedTerm)}`}
              >
                {relatedTerm}
              </Link>
            ))}
          </div>
        )}
      </dd>
    </div>
    );
  };

  return (
    <div className="surface-landing explore glossary-page">
      <div className="explore__header">
        <h1>Glossary</h1>
        <p className="measure">Definitions for cross-border payment terms.</p>
      </div>

      <div className="glossary-toolbar">
        <label className="glossary-toolbar__label" htmlFor="glossary-filter">Find a term</label>
        <div className="glossary-toolbar__controls">
          <input
            id="glossary-filter"
            type="search"
            className="explore__glossary-filter"
            placeholder="Filter terms…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            aria-label="Filter glossary terms"
          />
          <span className="glossary-toolbar__count" aria-live="polite">
            {filtered.length} {filtered.length === 1 ? "term" : "terms"}
          </span>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="glossary-empty">
          <h2>No terms match that search</h2>
          <p>Try a broader word or clear the filter to browse the full glossary.</p>
        </div>
      ) : (
        <div className="glossary-layout">
          <nav className="glossary-index" aria-label="Glossary alphabetical index">
            <span className="glossary-index__label">Jump to</span>
            <div className="glossary-index__letters">
              {ALPHABET.map((letter) => {
                const target = letterTargets.get(letter);
                return target ? (
                  <a
                    key={letter}
                    href={`#${target}`}
                    className={activeLetter === letter ? "glossary-index__letter glossary-index__letter--active" : "glossary-index__letter"}
                    aria-label={`Jump to ${letter}`}
                    aria-current={activeLetter === letter ? "true" : undefined}
                    onClick={() => setActiveLetter(letter)}
                  >
                    {letter}
                  </a>
                ) : (
                  <span key={letter} className="glossary-index__letter glossary-index__letter--disabled" aria-hidden="true">
                    {letter}
                  </span>
                );
              })}
            </div>
          </nav>

          <div className="glossary-results">
            <div className="glossary-results__summary">
              <h2>Definitions</h2>
              <span>{filtered.length} {filtered.length === 1 ? "term" : "terms"}</span>
            </div>
            <div className="glossary-sections">
              {groupedTerms.map((group) => (
                <section className="glossary-section" key={group.id} aria-labelledby={`glossary-${group.id}`}>
                  <div className="glossary-section__heading">
                    <h2 id={`glossary-${group.id}`}>{group.label}</h2>
                    <span>{group.entries.length} {group.entries.length === 1 ? "term" : "terms"}</span>
                  </div>
                  <dl className="glossary-grid">{group.entries.map(renderEntry)}</dl>
                </section>
              ))}

              {otherEntries.length > 0 && (
                <section className="glossary-section" aria-labelledby="glossary-other">
                  <div className="glossary-section__heading">
                    <h2 id="glossary-other">Other payment terms</h2>
                    <span>{otherEntries.length} terms</span>
                  </div>
                  <dl className="glossary-grid">{otherEntries.map(renderEntry)}</dl>
                </section>
              )}
            </div>
          </div>

          <aside className="glossary-recent" aria-labelledby="glossary-recent-heading">
            <h2 id="glossary-recent-heading">Recently viewed</h2>
            <ul className="glossary-recent__list">
              {RECENTLY_VIEWED_TERMS.map((term) => (
                <li key={term}>
                  <Link to={`/explore/glossary?term=${encodeURIComponent(term)}`} className="glossary-recent__link">
                    <span>{term}</span>
                    <span className="glossary-recent__icon" aria-hidden="true">◷</span>
                  </Link>
                </li>
              ))}
            </ul>
          </aside>
        </div>
      )}
    </div>
  );
}
