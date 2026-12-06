export interface CallInvite {
  callId: string;
  channelId: string;
  callerId: string;
  callerName: string;
  video: boolean;
  expiresAt: string;
}

export interface CallSession {
  callId: string;
  channelId: string;
  livekitUrl: string;
  token: string;
  tokenExpiresAt: string;
  participantIdentity: string;
  video: boolean;
  expiresAt: string;
}
