import assert from "node:assert/strict";

const codes = { unique: "P2002", foreignKey: "P2003" };

/** Expects Prisma to report a violated unique constraint or foreign key. */
export async function rejectsWith(kind: keyof typeof codes, query: Promise<unknown>) {
  await assert.rejects(query, (error: Error & { code?: string }) => {
    assert.equal(error.code, codes[kind], error.message);
    return true;
  });
}

/** Expects PostgreSQL to reject a row because of the named CHECK constraint. */
export async function rejectsCheck(constraint: string, query: Promise<unknown>) {
  await assert.rejects(query, new RegExp(`violates check constraint.*${constraint}`));
}
