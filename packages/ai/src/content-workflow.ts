import type { GeneratedContent } from './providers';

export type ContentReviewStatus = 'draft' | 'in-review' | 'approved' | 'rejected';
export type ContentOrigin = 'ai' | 'human';

export interface ContentRevision {
  version: number;
  origin: ContentOrigin;
  status: ContentReviewStatus;
  content: GeneratedContent;
  author: string;
  timestamp: number;
  note?: string;
}

export interface ContentWorkflowItem {
  stepId: string;
  version: number;
  origin: ContentOrigin;
  status: ContentReviewStatus;
  current: GeneratedContent;
  history: ContentRevision[];
  rejectionReason?: string;
}

export interface ContentDiff {
  titleChanged: boolean;
  contentChanged: boolean;
  ctaChanged: boolean;
  from: GeneratedContent;
  to: GeneratedContent;
}

/**
 * Tracks AI-generated vs human-edited tour copy through a review/approval
 * workflow (`draft -> in-review -> approved | rejected`) with immutable version history.
 */
export class ContentReviewWorkflow {
  private readonly items = new Map<string, ContentWorkflowItem>();

  proposeAI(stepId: string, content: GeneratedContent, model = 'ai'): ContentWorkflowItem {
    return this.recordRevision(stepId, content, 'ai', 'draft', model, 'AI generated');
  }

  editHuman(
    stepId: string,
    patch: Partial<GeneratedContent>,
    author = 'editor',
    note?: string,
  ): ContentWorkflowItem {
    const existing = this.items.get(stepId);
    const next: GeneratedContent = {
      title: patch.title ?? existing?.current.title ?? '',
      content: patch.content ?? existing?.current.content ?? '',
      ...(patch.cta !== undefined
        ? { cta: patch.cta }
        : existing?.current.cta
          ? { cta: existing.current.cta }
          : {}),
    };
    return this.recordRevision(stepId, next, 'human', 'draft', author, note);
  }

  submitForReview(stepId: string): ContentWorkflowItem {
    const item = this.requireItem(stepId);
    item.status = 'in-review';
    return item;
  }

  approve(stepId: string, reviewer = 'reviewer'): ContentWorkflowItem {
    const item = this.requireItem(stepId);
    item.status = 'approved';
    item.rejectionReason = undefined;
    const latest = item.history[item.history.length - 1];
    if (latest) {
      latest.status = 'approved';
      latest.note = `Approved by ${reviewer}`;
    }
    return item;
  }

  reject(stepId: string, reviewer: string, reason: string): ContentWorkflowItem {
    const item = this.requireItem(stepId);
    item.status = 'rejected';
    item.rejectionReason = reason;
    const latest = item.history[item.history.length - 1];
    if (latest) {
      latest.status = 'rejected';
      latest.note = `Rejected by ${reviewer}: ${reason}`;
    }
    return item;
  }

  rollback(stepId: string, version: number, author = 'system'): ContentWorkflowItem {
    const item = this.requireItem(stepId);
    const rev = item.history.find((r) => r.version === version);
    if (!rev) {
      throw new Error(`[WalkLoom AI] Version ${version} not found for step "${stepId}".`);
    }
    return this.recordRevision(
      stepId,
      { ...rev.content },
      rev.origin,
      'draft',
      author,
      `Rollback to v${version}`,
    );
  }

  diff(stepId: string, fromVersion: number, toVersion: number): ContentDiff {
    const item = this.requireItem(stepId);
    const a = item.history.find((r) => r.version === fromVersion);
    const b = item.history.find((r) => r.version === toVersion);
    if (!a || !b) {
      throw new Error(
        `[WalkLoom AI] Versions ${fromVersion}/${toVersion} not found for "${stepId}".`,
      );
    }
    return {
      titleChanged: a.content.title !== b.content.title,
      contentChanged: a.content.content !== b.content.content,
      ctaChanged: a.content.cta !== b.content.cta,
      from: a.content,
      to: b.content,
    };
  }

  getItem(stepId: string): ContentWorkflowItem | null {
    return this.items.get(stepId) ?? null;
  }

  listByStatus(status?: ContentReviewStatus): ContentWorkflowItem[] {
    const all = Array.from(this.items.values());
    return status ? all.filter((i) => i.status === status) : all;
  }

  exportApproved(): Record<string, GeneratedContent> {
    const out: Record<string, GeneratedContent> = {};
    for (const [id, item] of this.items) {
      if (item.status === 'approved') out[id] = { ...item.current };
    }
    return out;
  }

  serialize(): ContentWorkflowItem[] {
    return Array.from(this.items.values());
  }

  static deserialize(items: ContentWorkflowItem[]): ContentReviewWorkflow {
    const wf = new ContentReviewWorkflow();
    for (const item of items) {
      wf.items.set(item.stepId, {
        ...item,
        current: { ...item.current },
        history: item.history.map((h) => ({ ...h, content: { ...h.content } })),
      });
    }
    return wf;
  }

  private recordRevision(
    stepId: string,
    content: GeneratedContent,
    origin: ContentOrigin,
    status: ContentReviewStatus,
    author: string,
    note?: string,
  ): ContentWorkflowItem {
    const existing = this.items.get(stepId);
    const version = (existing?.version ?? 0) + 1;
    const rev: ContentRevision = {
      version,
      origin,
      status,
      content: { ...content },
      author,
      timestamp: Date.now(),
      ...(note ? { note } : {}),
    };
    const item: ContentWorkflowItem = {
      stepId,
      version,
      origin,
      status,
      current: { ...content },
      history: [...(existing?.history ?? []), rev],
    };
    this.items.set(stepId, item);
    return item;
  }

  private requireItem(stepId: string): ContentWorkflowItem {
    const item = this.items.get(stepId);
    if (!item) throw new Error(`[WalkLoom AI] No workflow entry for step "${stepId}".`);
    return item;
  }
}
