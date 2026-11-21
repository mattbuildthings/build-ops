import { supabase } from './supabase';
import type { DiaryEntry, ProjectContact, TodoItem } from './types';
import { flaggedWithoutTodo, type InboxState } from './inbox';
import { t } from './i18n';

/**
 * Supabase reads/writes for the Báo Cáo inbox and Đối Tác people & crews.
 * The logic that decides what is IN the inbox lives in inbox.ts (pure).
 */

// --- people & crews ---------------------------------------------------------

export async function fetchContacts(projectId: string): Promise<ProjectContact[]> {
  const { data, error } = await supabase
    .from('project_contacts')
    .select('*')
    .eq('project_id', projectId)
    .order('name', { ascending: true });
  if (error) {
    console.warn('Could not load contacts:', error);
    return [];
  }
  return (data || []) as ProjectContact[];
}

export async function saveContact(
  projectId: string,
  c: {
    id?: string;
    name: string;
    role?: string;
    phone?: string;
    kind?: ProjectContact['kind'];
    link?: string | null;
  }
): Promise<ProjectContact> {
  const row: Record<string, unknown> = {
    project_id: projectId,
    name: c.name.trim(),
    role: c.role?.trim() || null,
    phone: c.phone?.trim() || null
  };
  // Only sent when the caller set them, so a quick add from a task (name and
  // note only) never clears a type or link added on the Đối Tác screen.
  if (c.kind !== undefined) row.kind = c.kind || null;
  if (c.link !== undefined) row.link = c.link || null;
  const q = c.id
    ? supabase.from('project_contacts').update(row).eq('id', c.id).select().single()
    : supabase.from('project_contacts').insert(row).select().single();
  const { data, error } = await q;
  if (error) throw error;
  return data as ProjectContact;
}

export async function deleteContact(id: string): Promise<void> {
  const { error } = await supabase.from('project_contacts').delete().eq('id', id);
  if (error) throw error;
}

// --- inbox order / priority -------------------------------------------------

export async function fetchInboxStates(projectId: string): Promise<InboxState[]> {
  const { data, error } = await supabase
    .from('inbox_item_state')
    .select('item_key, is_priority, sort_order')
    .eq('project_id', projectId);
  if (error) {
    console.warn('Could not load inbox order:', error);
    return [];
  }
  return (data || []) as InboxState[];
}

export async function saveInboxStates(projectId: string, states: InboxState[]): Promise<void> {
  if (!states.length) return;
  const { error } = await supabase
    .from('inbox_item_state')
    .upsert(
      states.map((s) => ({ ...s, project_id: projectId, updated_at: new Date().toISOString() })),
      { onConflict: 'project_id,item_key' }
    );
  if (error) throw error;
}

// --- to-dos -----------------------------------------------------------------

/** Monday of the week containing `d`, as YYYY-MM-DD (the digest's week key). */
function mondayOf(d: Date): string {
  const x = new Date(d);
  const day = (x.getDay() + 6) % 7;
  x.setDate(x.getDate() - day);
  return x.toISOString().slice(0, 10);
}

/** Open to-dos belonging to these (project-scoped) entries. */
export async function fetchTodosForEntries(entryIds: string[]): Promise<TodoItem[]> {
  if (!entryIds.length) return [];
  const { data, error } = await supabase
    .from('todo_items')
    .select('*')
    .in('entry_id', entryIds)
    .eq('dismissed', false)
    .eq('is_done', false);
  if (error) {
    console.warn('Could not load to-dos:', error);
    return [];
  }
  return (data || []) as TodoItem[];
}

/**
 * Flagged entries normally become to-dos when someone opens the daily digest.
 * The inbox should not depend on that, so it creates any that are missing --
 * the same row the digest would create (upsert on the unique entry_id, so the
 * two can never duplicate).
 */
export async function ensureTodosForFlagged(entries: DiaryEntry[], todos: TodoItem[]): Promise<TodoItem[]> {
  const missing = flaggedWithoutTodo(entries, todos);
  if (!missing.length) return [];
  const week = mondayOf(new Date());
  const rows = missing.map((e, i) => ({
    entry_id: e.id,
    week_start: week,
    text:
      e.entry_flags?.find((f) => f.is_flagged)?.summary_bullet ||
      e.extracted_data?.summary_bullet ||
      e.extracted_data?.summary_vi ||
      e.transcription ||
      t('Nhật ký cần chú ý'),
    sort_order: 1000 + i,
    is_done: false
  }));
  const { data, error } = await supabase
    .from('todo_items')
    .upsert(rows, { onConflict: 'entry_id', ignoreDuplicates: true })
    .select();
  if (error) {
    console.warn('Could not create to-dos for flagged entries:', error);
    return [];
  }
  return ((data || []) as TodoItem[]).filter((x) => !x.is_done && !x.dismissed);
}

export async function updateTodo(
  id: string,
  patch: Partial<Pick<TodoItem, 'text' | 'due_date' | 'assignee_id' | 'assignee_contact_id' | 'priority' | 'is_done' | 'dismissed'>>
): Promise<void> {
  const { error } = await supabase.from('todo_items').update(patch).eq('id', id);
  if (error) throw error;
}

/** The entry's to-do, if it has one (open, done or dismissed). */
export async function fetchTodoForEntry(entryId: string): Promise<TodoItem | null> {
  const { data, error } = await supabase.from('todo_items').select('*').eq('entry_id', entryId).maybeSingle();
  if (error) {
    console.warn('Could not load the entry to-do:', error);
    return null;
  }
  return (data as TodoItem) ?? null;
}

/**
 * "Thêm vào Cần xử lý": puts a diary entry on the Báo Cáo inbox without
 * flagging -- or otherwise editing -- the entry itself, so it works on a
 * filed, locked entry too (todo_items is a separate table; the lock trigger
 * guards diary_entries only). One to-do per entry (unique entry_id): an
 * existing one that was marked done or dismissed is reopened, keeping its
 * text, assignee and due date.
 */
export async function addEntryToInbox(entry: DiaryEntry): Promise<TodoItem> {
  const existing = await fetchTodoForEntry(entry.id);
  if (existing) {
    const { data, error } = await supabase
      .from('todo_items')
      .update({ is_done: false, dismissed: false })
      .eq('id', existing.id)
      .select()
      .single();
    if (error) throw error;
    return data as TodoItem;
  }
  const { data, error } = await supabase
    .from('todo_items')
    .insert({
      entry_id: entry.id,
      week_start: mondayOf(new Date()),
      text:
        entry.extracted_data?.summary_bullet ||
        entry.extracted_data?.summary_vi ||
        entry.transcription ||
        t('Nhật ký cần xử lý'),
      sort_order: 1000,
      is_done: false
    })
    .select()
    .single();
  if (error) throw error;
  return data as TodoItem;
}
