export interface LanChatMessageDto {
  id: string;
  senderWorkstationId: string;
  senderDeviceId: string;
  senderName: string;
  senderRole?: string;
  targetDeviceId: string;
  targetName?: string;
  text: string;
  sampleId?: string;
  sampleNumber?: number | string;
  urgent?: boolean;
  createdAt: number;
}

export interface OnlineLanDeviceDto {
  id: string;
  name: string;
  platform: string;
  role: string;
  online: boolean;
  lastSeenAt: number;
}

export interface LanChatFeedResponse {
  messages: LanChatMessageDto[];
  onlineDevices: OnlineLanDeviceDto[];
  currentDevice: {
    id: string;
    name: string;
    isHost: boolean;
  };
}
