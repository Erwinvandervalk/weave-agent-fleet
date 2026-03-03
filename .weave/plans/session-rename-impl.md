# Session Rename — Implementation Plan

## TL;DR
> **Summary**: Replicate the existing workspace rename pattern to enable session renaming via sidebar context menu, double-click, and F2 — spanning DB function, PATCH endpoint, React hook, and sidebar UI wiring.
> **Estimated Effort**: Medium
> **GitHub Issue**: https://github.com/pgermishuys/weave-agent-fleet/issues/9

## Context
### Original Request
Users can rename workspaces but not sessions. Sessions show "Untitled" or auto-generated titles with no way to give them meaningful names. The issue asks to replicate the workspace rename pattern for sessions.

### Key Findings
1. **Workspace rename pattern** is the exact blueprint — 4 files, ~200 LOC total:
   - `updateWorkspaceDisplayName()` in `db-repository.ts` (L116-120)
   - `PATCH /api/workspaces/[id]/route.ts` (61 lines)
   - `useRenameWorkspace` hook (56 lines)
   - `sidebar-workspace-item.tsx` uses `InlineEdit` + `ContextMenu` + F2 trigger

2. **DB schema** (`database.ts` L72): `title TEXT NOT NULL DEFAULT 'Untitled'` — for new databases, change to `TEXT DEFAULT NULL`. For existing databases, SQLite's `CREATE TABLE IF NOT EXISTS` won't re-create, so existing `NOT NULL` constraint stays but we control inserts.

3. **`DbSession.title` type** (`db-repository.ts` L39): Currently `title: string` — must become `title: string | null`.

4. **`insertSession` fallback** (`db-repository.ts` L185): `title: sess.title ?? "Untitled"` → change to `sess.title ?? null`.

5. **Session creation** (`POST /api/sessions` route.ts L92): `title: session.title ?? title ?? "New Session"` → change to `session.title ?? title ?? null` so sessions without an explicit title get `null`.

6. **Existing `[id]/route.ts`** has GET and DELETE but **no PATCH** — we add one.

7. **`sidebar-session-item.tsx`** is currently a simple 48-line `<Link>` with no `ContextMenu`, no `InlineEdit`, no state. It needs significant expansion to match the workspace pattern.

8. **Title display locations** that need null-safe fallback:
   - `sidebar-session-item.tsx` L28: `session.title || session.id.slice(0, 12)` ← already has fallback
   - `live-session-card.tsx` L88: `session.title || session.id.slice(0, 12)`
   - `sessions/[id]/page.tsx` L270: `title={sessionId}` ← shows raw ID, should show title
   - `page.tsx` L95, 129, 143: various title usages in search/sort/delete

9. **Session detail page GET response** already includes the full `session` object with `title` field — so enriching the header just requires extracting `data.session?.title` into metadata.

10. **Test files exist** for both db-repository (`db-repository.test.ts`) and sessions route (`route.test.ts`) — both need additions. The route test already imports `DELETE` from the `[id]/route.ts` file (L45).

11. **`api-types.ts` L223**: `HistorySession.title` is already typed as `string | null` — correct.

## Objectives
### Core Objective
Enable users to rename sessions from the sidebar (context menu "Rename", double-click, F2) with persistence via PATCH endpoint, mirroring the workspace rename pattern.

### Deliverables
- [ ] `updateSessionTitle()` function in `db-repository.ts`
- [ ] `PATCH /api/sessions/[id]` endpoint
- [ ] `useRenameSession()` React hook
- [ ] Sidebar inline rename with context menu + F2
- [ ] Nullable title in schema + type definitions
- [ ] Consistent title fallback across all UI surfaces
- [ ] Session detail page shows title in header
- [ ] Tests for DB function and PATCH endpoint

### Definition of Done
- [ ] `npm run build` succeeds with no TypeScript errors
- [ ] `npm test` passes (existing + new tests)
- [ ] Right-click session in sidebar → "Rename" → type → Enter saves
- [ ] Double-click session name in sidebar triggers rename
- [ ] New sessions without explicit title show truncated session ID (not "Untitled")
- [ ] Session detail page header shows session title (or truncated ID)
- [ ] Rename persists across page refresh

### Guardrails (Must NOT)
- Must NOT break existing workspace rename
- Must NOT change the OpenCode SDK session — only our local DB title
- Must NOT introduce new npm dependencies
- Must NOT change session IDs or opencode_session_id

## TODOs

### Phase 1: Data Layer

- [ ] 1. **Make `sessions.title` nullable in schema**
  **What**: Update the CREATE TABLE statement for new databases and add a migration for existing ones. Update the `DbSession` type and `insertSession` fallback.
  **Files**: 
  - `src/lib/server/database.ts`
  - `src/lib/server/db-repository.ts`
  **Details**:
  - `database.ts` L72: Change `title TEXT NOT NULL DEFAULT 'Untitled'` → `title TEXT DEFAULT NULL`
  - `database.ts` — add a migration block after L121 (following the existing pattern):
    ```typescript
    // Migrate existing "Untitled" sessions to NULL for clean title fallback
    try {
      db.exec("UPDATE sessions SET title = NULL WHERE title = 'Untitled'");
    } catch {
      // Non-fatal — may fail if column still has NOT NULL constraint
    }
    ```
  - `db-repository.ts` L39: Change `title: string;` → `title: string | null;`
  - `db-repository.ts` L185: Change `title: sess.title ?? "Untitled"` → `title: sess.title ?? null`
  **Acceptance**: TypeScript compiles; `DbSession.title` is `string | null`; new sessions without title get `null`

- [ ] 2. **Add `updateSessionTitle()` DB function**
  **What**: Add a function mirroring `updateWorkspaceDisplayName` (L116-120)
  **Files**: `src/lib/server/db-repository.ts`
  **Details**:
  - Add after `updateSessionForResume` (around L239):
    ```typescript
    export function updateSessionTitle(id: string, title: string): void {
      getDb()
        .prepare("UPDATE sessions SET title = @title WHERE id = @id")
        .run({ id, title });
    }
    ```
  - Takes non-empty string (API layer validates)
  **Acceptance**: Function exists and is exported

- [ ] 3. **Update session creation to use null title**
  **What**: Stop defaulting new sessions to "New Session" — let them be `null`
  **Files**: `src/app/api/sessions/route.ts`
  **Details**:
  - L92: Change `title: session.title ?? title ?? "New Session"` → `title: session.title ?? title ?? null`
  - The OpenCode SDK `session.create()` at L57 still passes `title: title ?? "New Session"` to the SDK — that's fine, it controls the remote session. Our DB title is independent.
  **Acceptance**: New sessions created without explicit title have `null` in DB `title` column

- [ ] 4. **Add `sessionDisplayTitle()` utility function**
  **What**: Create a shared helper for consistent title fallback across all UI surfaces
  **Files**: `src/lib/utils.ts`
  **Details**:
  - Add to existing `utils.ts`:
    ```typescript
    /**
     * Returns the display title for a session.
     * Falls back to truncated session ID when no explicit title is set.
     */
    export function sessionDisplayTitle(
      title: string | null | undefined,
      sessionId: string,
      maxLen = 12
    ): string {
      return title && title !== "Untitled" ? title : sessionId.slice(0, maxLen);
    }
    ```
  - The `"Untitled"` guard provides backwards compatibility for sessions created before the migration
  **Acceptance**: Function exists and is exported

### Phase 2: API Layer

- [ ] 5. **Add PATCH handler to `sessions/[id]/route.ts`**
  **What**: Add a PATCH endpoint following the workspace PATCH pattern exactly
  **Files**: `src/app/api/sessions/[id]/route.ts`
  **Details**:
  - Add import: `updateSessionTitle` from `@/lib/server/db-repository`
  - Add `PATCH` export after the existing `DELETE`:
    ```typescript
    // PATCH /api/sessions/[id] — update the title of a session
    export async function PATCH(
      request: NextRequest,
      context: RouteContext
    ): Promise<NextResponse> {
      const { id } = await context.params;

      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
      }

      if (
        typeof body !== "object" ||
        body === null ||
        !("title" in body) ||
        typeof (body as Record<string, unknown>).title !== "string" ||
        (body as Record<string, unknown>).title === ""
      ) {
        return NextResponse.json(
          { error: "title is required and must be a non-empty string" },
          { status: 400 }
        );
      }

      const title = (body as Record<string, unknown>).title as string;

      // Resolve session — could be DB id or opencode session ID
      let dbSession;
      try {
        dbSession = getSession(id) ?? getSessionByOpencodeId(id);
      } catch {
        return NextResponse.json(
          { error: "Failed to look up session" },
          { status: 500 }
        );
      }

      if (!dbSession) {
        return NextResponse.json({ error: "Session not found" }, { status: 404 });
      }

      try {
        updateSessionTitle(dbSession.id, title);
      } catch {
        return NextResponse.json(
          { error: "Failed to update session title" },
          { status: 500 }
        );
      }

      return NextResponse.json({ id: dbSession.id, title }, { status: 200 });
    }
    ```
  - Key difference from workspace: session lookup tries both `getSession(id)` and `getSessionByOpencodeId(id)` because sidebar passes the opencode session ID
  **Acceptance**: `curl -X PATCH /api/sessions/<id> -d '{"title":"My Task"}' -H 'Content-Type: application/json'` returns 200

### Phase 3: Client Hook

- [ ] 6. **Create `useRenameSession` hook**
  **What**: Mirror `use-rename-workspace.ts` exactly, swapping workspace → session terminology
  **Files**: `src/hooks/use-rename-session.ts` (new file)
  **Details**:
  ```typescript
  "use client";

  import { useState } from "react";

  export interface UseRenameSessionResult {
    renameSession: (
      sessionId: string,
      title: string,
      onSuccess?: () => void
    ) => Promise<void>;
    isLoading: boolean;
    error?: string;
  }

  export function useRenameSession(): UseRenameSessionResult {
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | undefined>(undefined);

    const renameSession = async (
      sessionId: string,
      title: string,
      onSuccess?: () => void
    ): Promise<void> => {
      setIsLoading(true);
      setError(undefined);

      try {
        const response = await fetch(
          `/api/sessions/${encodeURIComponent(sessionId)}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ title }),
          }
        );

        if (!response.ok) {
          const body = await response.json().catch(() => ({}));
          throw new Error(
            (body as { error?: string }).error ?? `HTTP ${response.status}`
          );
        }

        onSuccess?.();
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to rename session";
        setError(message);
        throw err;
      } finally {
        setIsLoading(false);
      }
    };

    return { renameSession, isLoading, error };
  }
  ```
  **Acceptance**: Hook compiles; exports `renameSession`, `isLoading`, `error`

### Phase 4: Sidebar UI

- [ ] 7. **Wire `InlineEdit` + context menu into `sidebar-session-item.tsx`**
  **What**: Transform from a simple `<Link>` into a component with `InlineEdit`, `ContextMenu` with "Rename" option, and F2 keyboard trigger — matching `sidebar-workspace-item.tsx` pattern
  **Files**: `src/components/layout/sidebar-session-item.tsx`
  **Details**:
  - Add imports: `useState`, `useCallback`, `ContextMenu*`, `InlineEdit`, `useRenameSession`, `useSessionsContext`, `Pencil` icon, `sessionDisplayTitle`
  - Add state: `const [isRenaming, setIsRenaming] = useState(false);`
  - Add hook: `const { renameSession } = useRenameSession();`
  - Add context: `const { refetch } = useSessionsContext();`
  - Add handler:
    ```typescript
    const handleRename = useCallback(
      async (newName: string) => {
        try {
          await renameSession(session.id, newName, refetch);
        } catch {
          // error surfaced inside useRenameSession
        }
      },
      [session.id, renameSession, refetch]
    );
    ```
  - Use `sessionDisplayTitle(session.title, session.id)` for the display value
  - Wrap existing `<Link>` in `<ContextMenu>` + `<ContextMenuTrigger asChild>`
  - Add `<ContextMenuContent>` with Rename item:
    ```tsx
    <ContextMenuItem onClick={() => setIsRenaming(true)} className="gap-2 text-xs">
      <Pencil className="h-3.5 w-3.5" />
      Rename
    </ContextMenuItem>
    ```
  - Replace plain title `<span>` with `<InlineEdit>`:
    ```tsx
    <InlineEdit
      value={sessionDisplayTitle(session.title, session.id)}
      onSave={handleRename}
      editing={isRenaming}
      onEditingChange={setIsRenaming}
      className="truncate"
    />
    ```
  - Prevent link navigation when renaming: `onClick={(e) => { if (isRenaming) e.preventDefault(); }}`
  - Add hidden F2 trigger button: `<button data-rename-trigger className="sr-only" tabIndex={-1} onClick={() => setIsRenaming(true)} />`
  - **Important**: The session ID passed to the API is `session.id` which is the **opencode** session ID. The PATCH endpoint handles this via `getSessionByOpencodeId(id)` fallback.
  **Acceptance**: Right-click → "Rename" works; double-click works; F2 shortcut works; name persists after save

### Phase 5: Display Consistency

- [ ] 8. **Update title fallback across all UI surfaces**
  **What**: Use `sessionDisplayTitle()` helper everywhere sessions titles are displayed
  **Files**:
  - `src/components/layout/sidebar-session-item.tsx` — L28 (already handled by TODO 7)
  - `src/components/fleet/live-session-card.tsx` — L88
  - `src/app/page.tsx` — L95
  **Details**:
  - `live-session-card.tsx` L88: Replace `{session.title || session.id.slice(0, 12)}` with `{sessionDisplayTitle(session.title, session.id)}`
  - `page.tsx` L95: Replace `item?.session.title || sessionId.slice(0, 12)` with `sessionDisplayTitle(item?.session.title ?? null, sessionId)` — used in delete confirmation dialog title
  - Import `sessionDisplayTitle` from `@/lib/utils` in both files
  - `page.tsx` L129, L143: Search/sort already handle null correctly (`session.title?.toLowerCase()`, `a.session.title ?? a.session.id`)
  **Acceptance**: All surfaces show truncated ID when title is null/undefined/"Untitled"

- [ ] 9. **Show session title in detail page header**
  **What**: The session detail page header shows raw `sessionId`. It should show the display title.
  **Files**: `src/app/sessions/[id]/page.tsx`
  **Details**:
  - Extend `SessionMetadata` interface (L30-35) to include `title: string | null`:
    ```typescript
    interface SessionMetadata {
      workspaceId: string | null;
      workspaceDirectory: string | null;
      isolationStrategy: string | null;
      createdAt?: number;
      title: string | null;  // ← add
    }
    ```
  - In the metadata fetch handler (L132), add: `title: (data.session?.title as string) ?? null`
  - In the initial state, add `title: null`
  - L270: Change `title={sessionId}` → `title={sessionDisplayTitle(metadata.title, sessionId)}`
  - Import `sessionDisplayTitle` from `@/lib/utils`
  - The GET response at `/api/sessions/[id]` already includes the full session object with `title` field, so no API change needed
  **Acceptance**: Session detail page header shows session title (or truncated ID)

### Phase 6: Tests

- [ ] 10. **Add DB repository tests for `updateSessionTitle`**
  **What**: Add tests in the existing db-repository test file
  **Files**: `src/lib/server/__tests__/db-repository.test.ts`
  **Details**:
  - Import `updateSessionTitle` in the imports block
  - Add test after existing session tests (around L270):
    ```typescript
    it("UpdatesSessionTitle", () => {
      const { wsId, instId } = setup();
      const id = mkSessionId();
      insertSession({
        id,
        workspace_id: wsId,
        instance_id: instId,
        opencode_session_id: mkOpencodeSessionId(),
        directory: "/tmp/proj",
      });
      updateSessionTitle(id, "Bug Fix: Login");
      const sess = getSession(id);
      expect(sess?.title).toBe("Bug Fix: Login");
    });
    ```
  - Update existing test at L256: `expect(sess?.title).toBe("Untitled")` → `expect(sess?.title).toBeNull()` (since default changes to null)
  - Add test for null default:
    ```typescript
    it("InsertsSessionWithNullTitleByDefault", () => {
      const { wsId, instId } = setup();
      const id = mkSessionId();
      insertSession({
        id,
        workspace_id: wsId,
        instance_id: instId,
        opencode_session_id: mkOpencodeSessionId(),
        directory: "/tmp/proj",
      });
      const sess = getSession(id);
      expect(sess?.title).toBeNull();
    });
    ```
  **Acceptance**: `npm test -- src/lib/server/__tests__/db-repository.test.ts` passes

- [ ] 11. **Add PATCH endpoint tests for session rename**
  **What**: Add tests in the existing session route test file
  **Files**: `src/app/api/sessions/__tests__/route.test.ts`
  **Details**:
  - Add `updateSessionTitle` to the db-repository mock (L19-28):
    ```typescript
    updateSessionTitle: vi.fn(),
    ```
  - Import `PATCH` alongside existing `DELETE` import (L45):
    ```typescript
    import { DELETE, PATCH } from "@/app/api/sessions/[id]/route";
    ```
  - Add mock ref:
    ```typescript
    const mockUpdateSessionTitle = vi.mocked(dbRepository.updateSessionTitle);
    ```
  - Add test describe block:
    ```typescript
    describe("PATCH /api/sessions/[id]", () => {
      it("Returns400ForInvalidJsonBody", async () => { ... });
      it("Returns400WhenTitleIsMissing", async () => { ... });
      it("Returns400WhenTitleIsEmpty", async () => { ... });
      it("Returns404WhenSessionNotFound", async () => { ... });
      it("Returns200AndUpdatesTitle", async () => { ... });
      it("ResolvesSessionViaOpencodeId", async () => { ... });
    });
    ```
  - Each test creates a `NextRequest` with PATCH method and calls `PATCH(request, { params: Promise.resolve({ id: "..." }) })`
  - The "Returns200" test verifies `mockUpdateSessionTitle` was called with correct DB id and title
  - The "ResolvesViaOpencodeId" test has `mockGetSession.mockReturnValue(undefined)` and `mockGetSessionByOpencodeId.mockReturnValue(dbSession)` to verify the fallback lookup
  - Update `mockGetSession` reset in `beforeEach` if needed
  **Acceptance**: `npm test -- src/app/api/sessions/__tests__/route.test.ts` passes

- [ ] 12. **Add `sessionDisplayTitle` utility tests**
  **What**: Test the helper function edge cases
  **Files**: `src/lib/__tests__/format-utils.test.ts` (or create `src/lib/__tests__/utils.test.ts` if more appropriate)
  **Details**:
  - Test cases:
    - Returns title when title is a non-empty string
    - Returns truncated ID when title is null
    - Returns truncated ID when title is undefined
    - Returns truncated ID when title is "Untitled" (backwards compat)
    - Returns truncated ID when title is empty string (treated as falsy)
    - Respects custom `maxLen` parameter
  **Acceptance**: Tests pass

### Phase 7: Backward Compatibility

- [ ] 13. **Handle existing "Untitled" sessions in DB**
  **What**: The migration in TODO 1 converts `'Untitled'` → `NULL`. The `sessionDisplayTitle` utility also treats `"Untitled"` as no-title for any sessions the migration didn't catch.
  **Files**: Covered by TODOs 1 and 4 — no additional files
  **Details**:
  - The migration `UPDATE sessions SET title = NULL WHERE title = 'Untitled'` cleans up existing data
  - The `sessionDisplayTitle` helper has the `title !== "Untitled"` guard as a safety net
  - This dual approach ensures both old and new databases work correctly
  **Acceptance**: Existing sessions with "Untitled" title show truncated ID in all UI surfaces

## Implementation Order

```
TODO 1 (schema + types) → TODO 2 (DB function) → TODO 3 (creation default)
                                                       ↓
TODO 4 (utility) → TODO 8 (display consistency) → TODO 9 (detail page)
                                                       ↓
TODO 5 (PATCH endpoint) → TODO 6 (hook) → TODO 7 (sidebar UI)
                                                       ↓
TODO 10 (DB tests) + TODO 11 (API tests) + TODO 12 (utility tests)
                                                       ↓
TODO 13 (verify backward compat — no code, just verification)
```

Tasks 1–4 can proceed in sequence as they build on each other.
Tasks 5–7 can proceed after 1–4 are done.
Tasks 8–9 can proceed after 4 is done (independent of 5–7).
Tests (10–12) should be written last after the implementations stabilize.

## Verification
- [ ] `npm run build` completes without TypeScript errors
- [ ] `npm test` — all existing tests pass, new tests pass
- [ ] Manual: Create a new session → sidebar shows truncated session ID (not "Untitled")
- [ ] Manual: Right-click session in sidebar → Rename → type name → Enter → sidebar shows new name
- [ ] Manual: Double-click session name in sidebar → rename inline
- [ ] Manual: Navigate to session detail page → header shows the session title (or truncated ID)
- [ ] Manual: Rename a session → refresh page → name persists
- [ ] Manual: F2 on focused session item triggers rename
- [ ] No regressions in workspace rename functionality
