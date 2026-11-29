# Host history and operator experience

Two things about this deployment are not visible from the code, and both have cost significant time. The first
explains why the safety rules in this skill are as strict as they are. The second explains why a procedure that
is technically correct can still fail.

## Why the host is genuinely irreplaceable

The Hub does not run on a freshly provisioned instance. It runs on an Oracle Always Free ARM (A1) instance that
was **repurposed from a retired Foundry VTT host**, because provisioning a new one proved impossible.

The owner ran an automated provisioning retry loop for **317 attempts across more than 24 hours** and never once
obtained A1 capacity in the home region. Always Free A1 capacity in a given region is contended and can be
unavailable indefinitely; there is no queue and no entitlement. The existing instance was then adapted in place
rather than replaced.

The consequence is blunt: if this instance is terminated, or its boot volume is detached or destroyed, there is
no reliable way to get another one. That is why this skill forbids Stop, power off, halt, recreate, terminate,
shape-resize, and detach/attach outright, and why `docker compose down -v` and volume deletion are never a
rollback. A rebuild is not a slow recovery path here; it may be no recovery path at all.

Some related facts that have caused confusion:

- Oracle's **estimated cost** screen shows a non-zero monthly figure (around €10) even for a shape that is fully
  within Always Free. This is an artefact of the estimator, not a charge. Explain it rather than changing the
  shape to make the number look right.
- The instance carries **legacy configuration from its Foundry life**, including an unrelated service and its
  own networking and TLS history. Release automation is therefore scoped to an explicit allowlist of Hub Compose
  services and must fail closed on anything it does not recognise, rather than assuming the host is Hub-only in
  practice.
- Boot-volume capacity was expanded online rather than by resizing the shape. Online expansion is not a shape
  resize, and it is only ever done under a current runbook with explicit approval.

## Writing and running procedures for this operator

The person executing these runbooks is the project owner. They are technically capable and they want to
understand what they are doing — but they are not a career systems administrator, and they are running most of
these commands for the first time. Past runbooks failed not because the steps were wrong but because they
assumed knowledge the reader did not have. The feedback was direct and repeated: *"you are not writing things in
a clear enough manner"*, *"I got to step C8 and I don't understand what we are doing at ALL"*, *"just write
better, the guide is not helpful to someone who is not familiar"*.

So when you author or walk someone through a procedure:

- **Say what the step accomplishes before giving the command.** A step that only shows a command leaves the
  operator unable to tell success from failure, or to decide whether it is still needed.
- **Never stop at "verify you can connect".** Give the actual invocation, with the actual key or identifier
  filled in from what the operator has already told you. An instruction to confirm something without saying how
  is not a step.
- **Say explicitly when something does not need to be touched.** Silence about a setting reads as an omission,
  and the operator will go looking. "You do not need to change X" is worth a line.
- **Define the term the first time you use it.** OCID, compartment, subnet, annotated tag, lease, and outbox are
  all jargon to someone meeting them for the first time.
- **State where a command runs** — local machine, the host over SSH, or a serial console — because that is the
  most common source of a confusing error.

## Scripts must meet the operator where they are

Operator-facing automation failed in practice for avoidable reasons. Each of these turned into a round trip:

- It required environment variables to be exported when the operator had already written a perfectly good
  `~/.oci/config`. Read existing configuration first and fall back to environment overrides, rather than the
  other way round.
- It hard-coded a key path (`~/.campaignhub.pub`) that did not exist on the operator's machine, and aborted.
  Discover what is present, and name the exact file you expected when you cannot find it.
- It stopped on an ambiguity — several subnets existed — and told the operator to re-run with an identifier set.
  When a choice is ambiguous, list the candidates with human-readable names and let the operator pick, rather
  than failing and making them construct the flag.

A useful test: if the script's failure message cannot be acted on without reading the script's source, it is not
finished.

## Plans and evidence are files, not claims

One bootstrap design went through four rounds of review largely because revisions were announced before the
artefact on disk actually contained them. A plan, runbook, or evidence record counts as revised only when the
file itself does. Verify the artefact — path, size or hash, and the specific content you claim is there — and
report that, rather than a summary of intent. Reviewing a summary instead of the literal artefact wastes a full
round every time.

The same discipline applies to release evidence: record what was actually executed at the exact tag and SHA, and
keep historical results clearly historical.
