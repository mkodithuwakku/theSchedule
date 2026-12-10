import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import type { StoredTestState } from "../src/lib/test-state-shared";
import { overwriteWorkspaceBackupWithClient } from "../src/lib/workspace-backup";

// Administrative, database-authenticated promotion. Dry run unless --apply is supplied.
async function main() {
  const args = process.argv.slice(2);
  const option = (name: string) => {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : undefined;
  };
  const storeId = option("--store");
  const email = option("--email")?.trim().toLowerCase();
  const actorEmail = option("--actor")?.trim().toLowerCase();
  const expectedVersion = Number(option("--expected-version"));
  const apply = args.includes("--apply");
  assert(storeId && email && actorEmail && (!apply || Number.isSafeInteger(expectedVersion)),
    "Usage: --store ID --email EMAIL --actor MANAGER_EMAIL [--apply --expected-version N]");

  await prisma.$transaction(async (tx) => {
    const user = await tx.user.findUniqueOrThrow({ where: { email } });
    const membership = await tx.storeMembership.findUniqueOrThrow({ where: { storeId_userId: { storeId, userId: user.id } } });
    const actor = await tx.user.findUniqueOrThrow({ where: { email: actorEmail } });
    const actorMembership = await tx.storeMembership.findUniqueOrThrow({ where: { storeId_userId: { storeId, userId: actor.id } } });
    assert(user.active && membership.active, "Only an active store member can be promoted.");
    assert(actor.active && actorMembership.active && actorMembership.role === "manager", "The actor must be an active manager of this store.");
    const record = await tx.storeWorkspaceState.findUniqueOrThrow({ where: { storeId } });
    if (apply) assert.equal(record.version, expectedVersion, "The workspace changed; run a fresh dry run.");
    const before = record.data as unknown as StoredTestState;
    const matches = before.people.filter((person) => person.email.trim().toLowerCase() === email);
    assert.equal(matches.length, 1, "Expected exactly one matching workspace profile.");
    const person = matches[0];
    assert(person.active, "The workspace profile must be active.");
    const workspaceActor = before.people.find((person) => person.email.trim().toLowerCase() === actorEmail);
    assert(workspaceActor?.active && workspaceActor.role === "manager", "The actor's workspace profile must be an active manager.");
    const changed = user.role !== "manager" || membership.role !== "manager" || person.role !== "manager";
    const summary = { mode: apply ? "applied" : "dry-run", changed, storeId, email, userId: user.id,
      membershipId: membership.id, workspacePersonId: person.id, version: record.version,
      before: { userRole: user.role, membershipRole: membership.role, workspaceRole: person.role },
      after: { userRole: "manager", membershipRole: "manager", workspaceRole: "manager" } };
    if (!changed || !apply) {
      console.log(JSON.stringify(summary, null, 2));
      return;
    }

    const now = new Date();
    const auditId = `audit_manager_promotion_${randomUUID()}`;
    const after: StoredTestState = { ...before,
      people: before.people.map((entry) => entry.id === person.id ? { ...entry, role: "manager" } : entry),
      auditLog: [{ id: auditId, actorId: workspaceActor.id, action: "store_member_promoted", entityType: "StoreMembership", entityId: membership.id,
        summary: `Promoted ${person.name} to manager at the owner's request.`, createdAt: now.toISOString() }, ...before.auditLog]
    };
    // Preserve all scheduling data, identities and unrelated profile fields exactly.
    assert.deepEqual({ ...after, people: before.people, auditLog: before.auditLog }, before);
    assert.deepEqual(after.people.find((entry) => entry.id === person.id), { ...person, role: "manager" });
    const backup = await overwriteWorkspaceBackupWithClient(tx, storeId, "manual");
    assert.equal(backup.sourceVersion, record.version);
    await tx.user.update({ where: { id: user.id }, data: { role: "manager" } });
    await tx.storeMembership.update({ where: { id: membership.id }, data: { role: "manager" } });
    const updated = await tx.storeWorkspaceState.updateMany({
      where: { storeId, version: record.version, data: { path: ["uatRunId"], equals: before.uatRunId } },
      data: { data: after as unknown as Prisma.InputJsonValue, version: { increment: 1 } }
    });
    assert.equal(updated.count, 1, "Concurrent workspace change; promotion rolled back.");
    await tx.auditLog.create({ data: { id: auditId, storeId, actorUserId: actor.id, action: "store_member_promoted",
      entityType: "StoreMembership", entityId: membership.id,
      beforeJson: { ...summary.before, workspaceVersion: record.version },
      afterJson: { ...summary.after, workspaceVersion: record.version + 1, userId: user.id, workspacePersonId: person.id }
    } });
    const saved = await tx.storeWorkspaceState.findUniqueOrThrow({ where: { storeId } });
    assert.deepEqual(saved.data, JSON.parse(JSON.stringify(after)));
    console.log(JSON.stringify({ ...summary, newVersion: saved.version, backupSourceVersion: backup.sourceVersion, auditId }, null, 2));
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 });
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
