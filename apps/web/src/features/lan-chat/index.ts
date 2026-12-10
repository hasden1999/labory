export { default as LanChatHub } from './ui/LanChatHub';
export {
  loadChatLastSeenTs,
  loadWorkstationChatLabel,
  playSoftChatPing,
  QUICK_LAB_PINGS,
  saveChatLastSeenTs,
  saveWorkstationChatLabel,
  LAN_CHAT_LAST_SEEN_KEY,
  WORKSTATION_CHAT_LABEL_KEY,
  type QuickLabPing,
} from './lib/chatHelpers';
export type {
  LanChatFeedResponse,
  LanChatMessageDto,
  OnlineLanDeviceDto,
} from './model/types';
