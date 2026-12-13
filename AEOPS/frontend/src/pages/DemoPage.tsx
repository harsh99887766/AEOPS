import { useState, type FormEvent } from "react";
import { ApprovalCard } from "../components/ApprovalCard";
import type { ApprovalPayload } from "../types";
import styles from "./DemoPage.module.css";

type DemoDomain = "github" | "aws" | "database";

type DemoStage =
  | "incident"
  | "diagnosed"
  | "approval"
  | "commitCheck"
  | "execution"
  | "verification"
  | "verified"
  | "revertApproval"
  | "revertCheck"
  | "reverted"
  | "rejected";

const stages = ["Diagnose", "Propose", "Approve", "Recheck", "Execute", "Verify", "Revert"];

interface DemoScenario {
  domain: DemoDomain;
  plugin: string;
  incidentId: string;
  title: string;
  service: string;
  detected: string;
  evidence: string;
  cause: string;
  action: string;
  reason: string;
  command: string;
  undo: string;
  resource: string;
  before: string;
  after: string;
  sample: string;
}

const SCENARIOS: Record<DemoDomain, DemoScenario> = {
  database: {
    domain: "database",
    plugin: "database",
    incidentId: "INC-2847",
    title: "Orders API latency spike",
    service: "production · orders",
    detected: "12 min ago",
    evidence: "Sequential scan on public.orders · 2.4M rows scanned · query p95 8.4 s",
    cause: "Missing composite index for status filter and created_at sort.",
    action: "Create an index for the orders status and created_at lookup",
    reason: "The query plan shows a sequential scan across 2.4 million orders. This index targets the filter and sort used by the slow endpoint.",
    command: "CREATE INDEX CONCURRENTLY idx_orders_status_created_at\n  ON public.orders (status, created_at DESC);",
    undo: "DROP INDEX CONCURRENTLY public.idx_orders_status_created_at;",
    resource: "table: public.orders",
    before: "8.4 s",
    after: "180 ms",
    sample: "The PostgreSQL orders query is slow and scans the whole table when filtering by status.",
  },
  aws: {
    domain: "aws",
    plugin: "aws",
    incidentId: "INC-3912",
    title: "Checkout service instance stopped",
    service: "production · us-east-1",
    detected: "6 min ago",
    evidence: "EC2 instance i-0abc1234 is stopped · checkout service health check failing",
    cause: "The checkout service's EC2 instance is stopped while traffic is still routed to it.",
    action: "Start EC2 instance i-0abc1234",
    reason: "Read-only EC2 state inspection found the instance stopped. Starting this instance restores the service; the recorded undo is to stop it again.",
    command: 'ec2.start_instances(InstanceIds=["i-0abc1234"])',
    undo: 'ec2.stop_instances(InstanceIds=["i-0abc1234"])',
    resource: "instance: i-0abc1234",
    before: "unhealthy",
    after: "healthy",
    sample: "The AWS EC2 checkout instance is stopped and the service health check is failing.",
  },
  github: {
    domain: "github",
    plugin: "github",
    incidentId: "INC-5128",
    title: "Python repository tests failing",
    service: "checkout-api · main",
    detected: "18 min ago",
    evidence: "pytest failure · test_empty_order_list · ZeroDivisionError in order_summary.py",
    cause: "The order summary calculates an average without handling an empty list.",
    action: "Guard the order summary against an empty list",
    reason: "The failing test reproduces against the repository. This patch handles the empty input while preserving the existing behavior for non-empty orders.",
    command: "@@ def average_order_total(orders):\n-    return sum(orders) / len(orders)\n+    if not orders:\n+        return 0\n+    return sum(orders) / len(orders)",
    undo: "Restore the original contents of order_summary.py.",
    resource: "repo: order_summary.py",
    before: "1 failing test",
    after: "all tests passing",
    sample: "The Python repo tests fail because order_summary.py divides by zero for an empty list.",
  },
};

const ROUTING_KEYWORDS: Record<DemoDomain, string[]> = {
  database: ["database", "postgres", "postgresql", "sql", "query", "queries", "index", "lock", "deadlock", "table", "slow"],
  aws: ["aws", "ec2", "instance", "security group", "cloudwatch", "alarm", "s3", "vpc", "reboot", "stopped"],
  github: ["github", "repository", "repo", "python", "pytest", "test", "tests", "failing", "traceback", "exception", "code", "bug"],
};

function classifyIssue(issue: string): DemoDomain | null {
  const text = issue.toLowerCase();
  const scores = (Object.keys(ROUTING_KEYWORDS) as DemoDomain[]).map((domain) => ({
    domain,
    score: ROUTING_KEYWORDS[domain].reduce(
      (total, keyword) => total + (text.includes(keyword) ? 1 : 0),
      0,
    ),
  }));
  const highest = Math.max(...scores.map(({ score }) => score));
  const matches = scores.filter(({ score }) => score === highest && score > 0);
  return matches.length === 1 ? matches[0].domain : null;
}

const stageIndex: Record<DemoStage, number> = {
  incident: 0,
  diagnosed: 1,
  approval: 1,
  commitCheck: 3,
  execution: 4,
  verification: 5,
  verified: 5,
  revertApproval: 6,
  revertCheck: 6,
  reverted: 6,
  rejected: 2,
};

function makeApproval(scenario: DemoScenario, kind: "execute" | "revert"): ApprovalPayload {
  const isRevert = kind === "revert";
  return {
  type: "approval_required",
  action_id: `demo-${kind}-${scenario.domain}-4821`,
  kind,
  plugin: scenario.plugin,
  description: isRevert ? `Revert: ${scenario.action}` : scenario.action,
  diff_or_command: isRevert ? scenario.undo : scenario.command,
  reason: isRevert
    ? `This restores the state recorded before the approved ${scenario.plugin} action.`
    : scenario.reason,
  risk_level: "low",
  revertible: true,
  resources: [scenario.resource],
};
}

const progressCopy: Partial<Record<DemoStage, { title: string; detail: string }>> = {
  diagnosed: {
    title: "Diagnosis complete",
    detail: "The selected plugin used read-only inspection to identify the issue and its likely cause.",
  },
  approval: {
    title: "Review the proposed change",
    detail: "The exact plugin action, affected resource, reason, and stored undo are shown before approval.",
  },
  commitCheck: {
    title: "Approval recorded",
    detail: "Before execution, AEOps checks that the proposal and system fingerprint still match.",
  },
  execution: {
    title: "Commit-time check passed",
    detail: "The approved proposal is unchanged. The selected plugin action is ready to run.",
  },
  verification: {
    title: "Action executed",
    detail: "The change was applied only after approval. Verify the service before closing the incident.",
  },
  verified: {
    title: "Service verified",
    detail: "The simulated endpoint is healthy. The change can be reverted through its own approval gate.",
  },
  revertApproval: {
    title: "Revert requires approval too",
    detail: "Review the stored undo. No rollback occurs until you approve this separate action.",
  },
  revertCheck: {
    title: "Revert approval recorded",
    detail: "AEOps rechecks the proposal and current state before applying the approved undo.",
  },
  reverted: {
    title: "Revert verified",
    detail: "The approved undo restored the selected resource to its recorded original state.",
  },
  rejected: {
    title: "Proposal rejected",
    detail: "No action was executed. Start again to replay the walkthrough.",
  },
};

export function DemoPage() {
  const [stage, setStage] = useState<DemoStage>("incident");
  const [issue, setIssue] = useState("");
  const [scenario, setScenario] = useState<DemoScenario | null>(null);
  const [routeError, setRouteError] = useState("");
  const activeIndex = stageIndex[stage];
  const progress = progressCopy[stage];
  const approval = scenario && stage === "approval"
    ? makeApproval(scenario, "execute")
    : scenario && stage === "revertApproval"
      ? makeApproval(scenario, "revert")
      : null;

  const startScenario = (domain: DemoDomain, submittedIssue: string) => {
    if (!submittedIssue.trim()) {
      setRouteError("Describe an issue before choosing a plugin.");
      return;
    }
    setScenario({ ...SCENARIOS[domain], sample: submittedIssue.trim() });
    setIssue(submittedIssue.trim());
    setRouteError("");
    setStage("incident");
  };

  const classify = (event: FormEvent) => {
    event.preventDefault();
    const text = issue.trim();
    if (!text) {
      setRouteError("Describe an issue first, or choose one of the sample incidents.");
      return;
    }
    const domain = classifyIssue(text);
    if (!domain) {
      setScenario(null);
      setRouteError("I couldn't confidently identify one domain. Choose the plugin to continue.");
      return;
    }
    startScenario(domain, text);
  };

  const decide = (decision: "approve" | "reject") => {
    if (decision === "reject") {
      setStage("rejected");
      return;
    }
    setStage(stage === "approval" ? "commitCheck" : "revertCheck");
  };

  const reset = () => {
    setStage("incident");
    setScenario(null);
    setRouteError("");
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <a className={styles.brand} href="#/session" aria-label="Exit demo and return to AEOps">
          <span className={styles.brandMark}>A</span>
          <span>AEOps</span>
        </a>
        <div className={styles.headerRight}>
          <span className={styles.demoBadge}><span /> Interactive demo</span>
          <a className={styles.exitLink} href="#/session">Exit demo <span aria-hidden="true">↗</span></a>
        </div>
      </header>

      <main className={styles.main}>
        <div className={styles.eyebrow}>INCIDENT RESPONSE · WALKTHROUGH</div>
        <div className={styles.intro}>
          <div>
            <h1>One issue.<br /><span>The right plugin.</span></h1>
            <p>Describe an incident. AEOps routes it to a domain, then guides you through a governed fix.</p>
          </div>
          <div className={styles.simulationNotice}>
            <span className={styles.noticeIcon}>i</span>
            <span><strong>Simulated routing and actions</strong><br />No backend connection. No real systems changed.</span>
          </div>
        </div>

        {!scenario && (
          <section className={styles.intake} aria-label="Describe an incident">
            <div className={styles.intakeHeading}>
              <span className={styles.intakeIcon}>01</span>
              <div><h2>What needs attention?</h2><p>Enter an issue and the demo classifier will select a domain plugin.</p></div>
            </div>
            <form onSubmit={classify}>
              <label className={styles.issueLabel} htmlFor="demo-issue">INCIDENT DESCRIPTION</label>
              <textarea
                id="demo-issue"
                value={issue}
                onChange={(event) => { setIssue(event.target.value); setRouteError(""); }}
                placeholder="For example: The AWS EC2 checkout instance is stopped..."
                rows={3}
              />
              {routeError && (
                <div className={styles.routeError} role="alert">
                  <p>{routeError}</p>
                  <div className={styles.domainChoices}>
                    {(Object.keys(SCENARIOS) as DemoDomain[]).map((domain) => (
                      <button key={domain} type="button" onClick={() => startScenario(domain, issue)}>
                        Use {domain === "github" ? "GitHub" : domain === "aws" ? "AWS" : "Database"}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className={styles.intakeFooter}>
                <span>Try a sample:</span>
                {(Object.keys(SCENARIOS) as DemoDomain[]).map((domain) => (
                  <button className={styles.sampleButton} type="button" key={domain} onClick={() => setIssue(SCENARIOS[domain].sample)}>
                    {domain === "github" ? "GitHub tests" : domain === "aws" ? "AWS instance" : "Slow database"}
                  </button>
                ))}
                <button className={styles.classifyButton} type="submit">Classify issue <span aria-hidden="true">→</span></button>
              </div>
            </form>
          </section>
        )}

        {scenario && <nav className={styles.progress} aria-label="Remediation workflow">
          {stages.map((label, index) => {
            const complete = index < activeIndex || stage === "reverted" && index <= activeIndex;
            const current = index === activeIndex && stage !== "rejected" && stage !== "reverted";
            return (
              <div className={`${styles.progressStep} ${complete ? styles.complete : ""} ${current ? styles.current : ""}`} key={label}>
                <span className={styles.stepDot}>{complete ? "✓" : index + 1}</span>
                <span>{label}</span>
              </div>
            );
          })}
        </nav>}

        {scenario && (
        <section className={styles.incidentCard} aria-label="Simulated incident">
          <div className={styles.incidentMain}>
            <div className={styles.incidentMeta}>
              <span className={styles.incidentId}>{scenario.incidentId}</span>
              <span className={styles.incidentStatus}><span /> Investigating</span>
              <span className={`${styles.databaseTag} ${styles[scenario.domain]}`}>{scenario.domain}</span>
            </div>
            <h2>{scenario.title}</h2>
            <p>{issue}</p>
            <div className={styles.incidentFacts}>
              <div><span>Current status</span><strong className={scenario.domain === "database" ? styles.latency : ""}>{scenario.before}</strong></div>
              <div><span>Service</span><strong>{scenario.service}</strong></div>
              <div><span>Detected</span><strong>{scenario.detected}</strong></div>
            </div>
          </div>
          <aside className={styles.guardrail}>
            <div className={styles.guardrailTitle}><span className={styles.lockIcon}>✓</span> Routed to {scenario.plugin}</div>
            <p>The selected domain diagnoses the issue. Every proposed change still requires human approval.</p>
            <div className={styles.guardrailRule}><span /> Nothing changes automatically</div>
          </aside>
        </section>
        )}

        {scenario && <div className={styles.workspace}>
          <section className={styles.activity} aria-live="polite">
            <div className={styles.sectionHeading}>
              <div>
                <span className={styles.eyebrow}>REMEDIATION SESSION</span>
                <h2>Incident timeline</h2>
              </div>
              <span className={styles.sessionChip}><span /> {scenario.plugin.toUpperCase()} PLUGIN</span>
            </div>

            <div className={styles.timeline}>
              <div className={`${styles.timelineMarker} ${stage !== "incident" ? styles.markerDone : ""}`}>{stage === "incident" ? "1" : "✓"}</div>
              <div className={styles.timelineContent}>
                <div className={styles.timelineTitle}>Incident received <span>NOW</span></div>
                <p>{issue}</p>
              </div>
            </div>

            {stage === "incident" && (
              <div className={styles.actionPanel}>
                <div className={styles.actionEyebrow}>STEP 01 · CLASSIFIED TO {scenario.plugin.toUpperCase()}</div>
                <h3>Run a read-only {scenario.plugin} diagnosis.</h3>
                <p>The selected plugin inspects the relevant system without writing to it.</p>
                <button className={styles.primaryButton} onClick={() => setStage("diagnosed")}>Run diagnosis <span aria-hidden="true">→</span></button>
              </div>
            )}

            {stage !== "incident" && (
              <div className={styles.timeline}>
                <div className={`${styles.timelineMarker} ${stage !== "diagnosed" ? styles.markerDone : ""}`}>{stage === "diagnosed" ? "2" : "✓"}</div>
                <div className={styles.timelineContent}>
                  <div className={styles.timelineTitle}>{scenario.plugin} diagnosis <span>READ-ONLY</span></div>
                  <p>{scenario.evidence}</p>
                  <div className={styles.evidence}>
                    <span className={styles.evidenceIcon}>⌕</span>
                    <div><strong>Likely cause</strong><p>{scenario.cause}</p></div>
                    <span className={styles.confidence}>HIGH CONFIDENCE</span>
                  </div>
                </div>
              </div>
            )}

            {stage === "diagnosed" && (
              <div className={styles.actionPanel}>
                <div className={styles.actionEyebrow}>STEP 02 · {scenario.plugin.toUpperCase()} PROPOSES A FIX</div>
                <h3>Prepare a specific, reversible change.</h3>
                <p>The proposed action is scoped to the diagnosed resource. Its undo is stored before approval is requested.</p>
                <div className={styles.undoPreview}><span>UNDO STORED</span><code>{scenario.undo}</code></div>
                <button className={styles.primaryButton} onClick={() => setStage("approval")}>Review proposed change <span aria-hidden="true">→</span></button>
              </div>
            )}

            {progress && (
              <div className={styles.timeline}>
                <div className={`${styles.timelineMarker} ${["verified", "reverted", "rejected"].includes(stage) ? styles.markerDone : ""}`}>{stage === "rejected" ? "×" : stage === "reverted" ? "✓" : "3"}</div>
                <div className={styles.timelineContent}>
                  <div className={styles.timelineTitle}>{progress.title}</div>
                  <p>{progress.detail}</p>
                  {approval && <ApprovalCard payload={approval} onDecide={decide} />}
                  {stage === "commitCheck" && (
                    <div className={styles.checkPanel}>
                      <div className={styles.checkTitle}>Ready for commit-time validation</div>
                      <p><span>✓</span> Exact approved proposal is recorded</p>
                      <p><span>✓</span> Revert action stored before approval</p>
                      <p><span>○</span> System fingerprint will be checked now</p>
                      <button className={styles.primaryButton} onClick={() => setStage("execution")}>Run commit-time check <span aria-hidden="true">→</span></button>
                    </div>
                  )}
                  {stage === "execution" && (
                    <div className={styles.checkPanel}>
                      <div className={styles.checkTitle}>Commit-time check passed</div>
                      <p><span>✓</span> Proposal digest matches the approved change</p>
                      <p><span>✓</span> System fingerprint is unchanged</p>
                      <p><span>✓</span> Plugin and permissions are still active</p>
                      <button className={styles.primaryButton} onClick={() => setStage("verification")}>Execute approved change <span aria-hidden="true">→</span></button>
                    </div>
                  )}
                  {stage === "verification" && (
                    <div className={styles.checkPanel}>
                      <div className={styles.checkTitle}>Approved {scenario.plugin} action completed in this simulation</div>
                      <p><span>✓</span> Approved action executed</p>
                      <p><span>○</span> Verify the affected resource and service health</p>
                      <button className={styles.primaryButton} onClick={() => setStage("verified")}>Verify service health <span aria-hidden="true">→</span></button>
                    </div>
                  )}
                  {stage === "verified" && (
                    <div className={styles.outcome}>
                      <span className={styles.outcomeIcon}>✓</span>
                      <div><strong>Verification passed</strong><p>Simulated status improved from {scenario.before} to {scenario.after}.</p></div>
                    </div>
                  )}
                  {stage === "revertCheck" && (
                    <div className={styles.checkPanel}>
                      <div className={styles.checkTitle}>Revert is approved, not yet applied</div>
                      <p><span>✓</span> Stored undo matches the approved action</p>
                      <p><span>✓</span> Current system fingerprint is unchanged</p>
                      <button className={styles.primaryButton} onClick={() => setStage("reverted")}>Recheck and apply revert <span aria-hidden="true">→</span></button>
                    </div>
                  )}
                  {stage === "reverted" && (
                    <div className={styles.outcome}>
                      <span className={styles.outcomeIcon}>✓</span>
                      <div><strong>Undo completed</strong><p>The demo returned the {scenario.plugin} resource to its recorded original state.</p></div>
                    </div>
                  )}
                  {stage === "rejected" && (
                    <div className={styles.rejected}>Rejected · no changes were made.</div>
                  )}
                </div>
              </div>
            )}

            {stage === "verified" && (
              <div className={styles.actionPanel}>
                <div className={styles.actionEyebrow}>OPTIONAL · SEPARATE APPROVAL GATE</div>
                <h3>Need to roll it back?</h3>
                <p>Reverting is also a governed action. Review and approve the stored undo separately.</p>
                <button className={styles.secondaryButton} onClick={() => setStage("revertApproval")}>Request a revert <span aria-hidden="true">→</span></button>
              </div>
            )}

            {stage === "reverted" || stage === "rejected" ? (
              <button className={styles.resetButton} onClick={reset}>↺ Replay walkthrough</button>
            ) : null}
          </section>

          <aside className={styles.sidePanel}>
            <div className={styles.sideHeading}>GOVERNANCE CHECKS</div>
            <h3>Built into the workflow.</h3>
            <div className={styles.governanceList}>
              <div className={styles.governanceItem}><span className={styles.governanceIcon}>01</span><div><strong>Read-only diagnosis</strong><p>Investigate before proposing changes.</p></div></div>
              <div className={styles.governanceItem}><span className={styles.governanceIcon}>02</span><div><strong>Undo prepared first</strong><p>Revert is stored before approval.</p></div></div>
              <div className={styles.governanceItem}><span className={styles.governanceIcon}>03</span><div><strong>Exact-change approval</strong><p>Review the command and affected resource.</p></div></div>
              <div className={styles.governanceItem}><span className={styles.governanceIcon}>04</span><div><strong>Commit-time recheck</strong><p>Changed state voids the approval.</p></div></div>
              <div className={styles.governanceItem}><span className={styles.governanceIcon}>05</span><div><strong>Verify or revert</strong><p>Check results; rollback needs approval too.</p></div></div>
            </div>
            <div className={styles.auditNote}><span>⌁</span><p><strong>Auditable by design</strong><br />Every decision has a recorded action and outcome.</p></div>
          </aside>
        </div>}
        <footer className={styles.footer}>
          <span>AEOps · Governed incident remediation</span>
          <a href="#/session">Run a live session <span aria-hidden="true">↗</span></a>
        </footer>
      </main>
    </div>
  );
}
