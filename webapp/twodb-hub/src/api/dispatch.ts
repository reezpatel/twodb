// Written by `twodb types`. Do not edit.
import type { Id } from "./client.ts";

/** Can be called from outside. */
export interface Methods {
  /** All machines of the workspace that have a worker, whether they are online, and how busy they are. */
  "dispatch.workers.list": { params: ListMachines; result: Machine[]; error: never };
  /** Starts a job and gives what [`WatchJob`] gives. If the caller goes away, the job is stopped. */
  "dispatch.run": { params: Run; piece: JobPiece; error: never };
  /** Runs a command on a machine and gives back at once. Ask with `dispatch.job.get` how it goes. */
  "dispatch.job.start": { params: StartJob; result: JobInfo; error: never };
  /** Newest first, at most 100. */
  "dispatch.job.list": { params: ListJobs; result: JobInfo[]; error: never };
  /** One job with its state, without its output. Only for who started it and the owner of the machine. */
  "dispatch.job.get": { params: GetJob; result: JobInfo; error: never };
  /** All output from a place on, and what comes, until it is over. */
  "dispatch.job.watch": { params: WatchJob; piece: JobPiece; error: never };
  /** For its standard input. `end` closes it. */
  "dispatch.job.input": { params: WriteJob; result: null; error: never };
  /** Stops a job, or keeps it from starting. If it is over, nothing happens. */
  "dispatch.job.stop": { params: StopJob; result: JobInfo; error: never };
  /** Kept open by the worker. First comes everything that is not over, also what it has already. */
  "dispatch.worker.work": { params: Work; piece: Order; error: never };
  /** Can be sent again after a lost connection. */
  "dispatch.worker.report": { params: Report; result: number; error: never };
  /** The worker tells how busy its machine is. */
  "dispatch.worker.load": { params: TellLoad; result: null; error: never };
}

/** One job with its state, without its output. Only for who started it and the owner of the machine. */
export type GetJob = {
  id: Id<"Job">;
};

export type JobInfo = {
  command: string;
  created: number;
  ended: number | null;
  /** Names of the variables it got. */
  env: string[];
  /** Empty: the home folder. */
  folder: string;
  id: Id<"Job">;
  /** Which plugin asked for it, if it was one. */
  plugin: string | null;
  /** How many bytes it has written. */
  size: number;
  started: number | null;
  state: JobState;
  /** Somebody wants it to stop. */
  stopping: boolean;
  title: string;
  user: Id<"User">;
  worker: Id<"WorkerRow">;
};

export type JobPiece = ({
  job: JobInfo;
  kind: "job";
} | {
  at: number;
  data: string;
  kind: "output";
} | {
  kind: "still";
});

export type JobState = ({
  state: "waiting";
} | {
  state: "running";
} | {
  code: number | null;
  state: "ended";
} | {
  state: "stopped";
} | {
  state: "expired";
} | {
  state: "refused";
  why: string;
} | {
  state: "lost";
});

export type JobStateInput = ({
  state: "waiting";
} | {
  state: "running";
} | {
  code?: number | null;
  state: "ended";
} | {
  state: "stopped";
} | {
  state: "expired";
} | {
  state: "refused";
  why: string;
} | {
  state: "lost";
});

/** Newest first, at most 100. */
export type ListJobs = {
  /** Those older than this one. */
  before?: Id<"Job"> | null;
  worker?: Id<"WorkerRow"> | null;
};

/** All machines of the workspace that have a worker, whether they are online, and how busy they are. */
export type ListMachines = Record<string, never>;

export type Load = {
  /** Of the last minute, as `uptime` says it. */
  busy: number;
  cpus: number;
  /** Where the home folder is. */
  disk: number;
  disk_used: number;
  memory: number;
  memory_used: number;
};

export type Machine = {
  /** `false`: it runs no jobs. */
  commands: boolean;
  id: Id<"WorkerRow">;
  load: (Load | null);
  name: string;
  /** Its worker is connected at this moment. */
  online: boolean;
  seen_at: number;
  system: string;
  user: Id<"User">;
  version: string;
};

export type NewJob = {
  /** For `bash -lc`. */
  command: string;
  /** Also for secrets. They are neither shown nor logged. */
  env: Record<string, string>;
  /** Without one, the home folder of the worker. */
  folder?: string | null;
  /** Made by the caller. Sent twice, it is started once. */
  id: Id<"Job">;
  title?: string | null;
  /** How many seconds it waits for a worker that is offline. A day, if not given. */
  wait?: number | null;
  worker: Id<"WorkerRow">;
};

export type Order = ({
  command: string;
  env: Record<string, string>;
  folder: string;
  /** So much of its output is here. */
  have: number;
  id: Id<"Job">;
  kind: "job";
  /** Too late to start it. The worker only tells what became of it. */
  late: boolean;
  title: string;
} | {
  end: boolean;
  id: Id<"Job">;
  kind: "input";
  n: number;
  text: string;
} | {
  id: Id<"Job">;
  kind: "stop";
} | {
  kind: "still";
});

/** Can be sent again after a lost connection. */
export type Report = {
  /** How many bytes came before `data`, which is base64. */
  at: number;
  data: string;
  id: Id<"Job">;
  state?: (JobStateInput | null);
};

/** Starts a job and gives what [`WatchJob`] gives. If the caller goes away, the job is stopped. */
export type Run = {
  job: NewJob;
};

/** Runs a command on a machine and gives back at once. Ask with `dispatch.job.get` how it goes. */
export type StartJob = {
  job: NewJob;
};

/** Stops a job, or keeps it from starting. If it is over, nothing happens. */
export type StopJob = {
  id: Id<"Job">;
};

/** The worker tells how busy its machine is. */
export type TellLoad = {
  load: Load;
};

/** All output from a place on, and what comes, until it is over. */
export type WatchJob = {
  after: number;
  id: Id<"Job">;
};

/** Kept open by the worker. First comes everything that is not over, also what it has already. */
export type Work = Record<string, never>;

/** For its standard input. `end` closes it. */
export type WriteJob = {
  end: boolean;
  id: Id<"Job">;
  text: string;
};
