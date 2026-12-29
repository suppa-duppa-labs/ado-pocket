export type RawIdentity = { id: string; displayName: string; uniqueName?: string; isContainer?: boolean };
export type RawLabel = { name: string; active: boolean };
export type RawReviewer = RawIdentity & { vote: number; isRequired?: boolean };

export type RawPr = {
  pullRequestId: number;
  repository: { id: string; name: string; project?: { id: string } };
  forkSource?: { repository: { id: string; project?: { id: string } } };
  title: string;
  description?: string;
  createdBy: RawIdentity;
  creationDate: string;
  closedDate?: string;
  status: 'active' | 'completed' | 'abandoned' | 'notSet';
  isDraft: boolean;
  sourceRefName: string;
  targetRefName: string;
  mergeStatus?: string;
  mergeFailureMessage?: string;
  mergeFailureType?: string;
  lastMergeSourceCommit?: { commitId: string };
  lastMergeTargetCommit?: { commitId: string };
  lastMergeCommit?: { commitId: string };
  reviewers: RawReviewer[];
  /** Lists leave it out for a pull request without any. */
  labels?: RawLabel[];
  autoCompleteSetBy?: RawIdentity;
  completionOptions?: {
    mergeStrategy?: string;
    deleteSourceBranch?: boolean;
    transitionWorkItems?: boolean;
    mergeCommitMessage?: string;
  };
  completionQueueTime?: string;
};

export type RawComment = {
  id: number;
  parentCommentId: number;
  author: RawIdentity;
  content?: string;
  publishedDate: string;
  lastContentUpdatedDate: string;
  commentType: string;
  isDeleted?: boolean;
  usersLiked?: RawIdentity[];
};

type Position = { line: number; offset: number };
type Spot = Position | null;

export type RawThread = {
  id: number;
  publishedDate: string;
  isDeleted?: boolean;
  status?: string;
  comments: RawComment[];
  threadContext: {
    filePath: string;
    leftFileStart?: Position | null;
    leftFileEnd?: Position | null;
    rightFileStart?: Position | null;
    rightFileEnd?: Position | null;
  } | null;
  pullRequestThreadContext?: {
    iterationContext?: { firstComparingIteration: number; secondComparingIteration: number } | null;
    trackingCriteria?: {
      origFilePath?: string;
      origLeftFileStart?: Spot;
      origLeftFileEnd?: Spot;
      origRightFileStart?: Spot;
      origRightFileEnd?: Spot;
    } | null;
  } | null;
  properties?: Record<string, { $value: unknown }> | null;
  identities?: Record<string, RawIdentity> | null;
};

export type RawIteration = {
  id: number;
  createdDate: string;
  author: RawIdentity;
  sourceRefCommit: { commitId: string };
  commonRefCommit: { commitId: string };
};

export type RawEvaluation = {
  evaluationId: string;
  status: 'queued' | 'running' | 'approved' | 'rejected' | 'notApplicable' | 'broken';
  context?: { buildId?: number; isExpired?: boolean } | null;
  configuration: {
    id: number;
    isBlocking: boolean;
    isEnabled: boolean;
    isDeleted?: boolean;
    type: { id: string; displayName: string };
    settings: { displayName?: string; minimumApproverCount?: number; statusName?: string };
  };
};

export type RawStatus = {
  id: number;
  state: string;
  description?: string;
  targetUrl?: string;
  creationDate: string;
  context: { name: string; genre?: string };
};

export type RawRef = {
  name: string;
  objectId: string;
  peeledObjectId?: string;
  isLocked?: boolean;
  isLockedBy?: RawIdentity;
};

export type RawPolicy = {
  isEnabled: boolean;
  isBlocking: boolean;
  isDeleted?: boolean;
  settings: { scope?: { repositoryId?: string | null; refName?: string | null }[] };
};

export type RawCommit = {
  commitId: string;
  comment: string;
  commentTruncated?: boolean;
  author: { name: string; date: string };
};

export type List<T> = { value: T[]; count?: number };
