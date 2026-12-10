import { NextRequest, NextResponse } from 'next/server';
import {
  broadcastEvent,
  getOnlineConnectedDevicesSummary,
  isDeviceTokenActive,
  readActorWorkstationId,
} from '../../../../lib/networkDeviceManager';
import { isStrictLoopbackAccessRequest } from '../../../../lib/backupSecurity';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';
import {
  appendLanChatMessageSql,
  listLanChatMessagesSql,
  sanitizeShortLabel,
} from '../../../../lib/lanChatStore';

export const dynamic = 'force-dynamic';

function resolveCallerDevice(req: NextRequest): {
  deviceId: string;
  deviceName: string;
  isHost: boolean;
} {
  const token =
    req.headers.get('x-device-token') ||
    req.cookies.get('labryo_device_token')?.value ||
    null;

  if (token) {
    const check = isDeviceTokenActive(token);
    if (check.active && check.device) {
      return {
        deviceId: check.device.id,
        deviceName: check.device.name || 'حاسبة فرعية',
        isHost: false,
      };
    }
  }

  if (isStrictLoopbackAccessRequest(req)) {
    return {
      deviceId: 'host_server',
      deviceName: 'الحاسبة الرئيسية (السيرفر)',
      isHost: true,
    };
  }

  const wsFallback = readActorWorkstationId(req) || 'lan_client';
  return {
    deviceId: wsFallback,
    deviceName: 'حاسبة فرعية',
    isHost: false,
  };
}

export async function GET(req: NextRequest) {
  try {
    const guard = await enforceApiRbac(req, {
      routePath: '/api/network/chat',
      method: 'GET',
      allowViewerDevice: true,
    });
    if (!guard.ok) return guard.response;

    const caller = resolveCallerDevice(req);
    const sinceParam = Number(req.nextUrl.searchParams.get('since') || 0);
    const limitParam = Number(req.nextUrl.searchParams.get('limit') || 120);

    const messages = await listLanChatMessagesSql({
      viewerDeviceId: caller.deviceId,
      includeAllPrivate: false,
      since: Number.isFinite(sinceParam) && sinceParam > 0 ? sinceParam : 0,
      limit: Number.isFinite(limitParam) && limitParam > 0 ? limitParam : 120,
    });
    const onlineDevices = getOnlineConnectedDevicesSummary();

    return NextResponse.json({
      messages,
      onlineDevices,
      currentDevice: caller,
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'تعذر تحميل رسائل الدردشة الداخلية', {
      logTag: 'LanChatGET',
    });
  }
}

export async function POST(req: NextRequest) {
  try {
    const guard = await enforceApiRbac(req, {
      routePath: '/api/network/chat',
      method: 'POST',
    });
    if (!guard.ok) return guard.response;

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ message: 'بيانات الرسالة غير صالحة' }, { status: 400 });
    }

    const caller = resolveCallerDevice(req);
    const actorWsId = readActorWorkstationId(req) || caller.deviceId;

    const authUser = guard.user;
    const isRealUser = guard.via === 'SESSION' && Boolean(authUser?.name);
    const customLabel = sanitizeShortLabel((body as any).senderLabel, 48);
    const senderName = isRealUser
      ? `${authUser.name}${customLabel ? ` (${customLabel})` : ''}`
      : customLabel || caller.deviceName;
    const senderRole = isRealUser ? String(authUser.role || '') : undefined;

    const targetDeviceId = sanitizeShortLabel((body as any).targetDeviceId, 48) || 'ALL';
    const onlineDevices = getOnlineConnectedDevicesSummary();
    const matchedTarget =
      targetDeviceId !== 'ALL' ? onlineDevices.find((d) => d.id === targetDeviceId) : undefined;
    const targetName =
      targetDeviceId === 'ALL'
        ? 'الكل'
        : matchedTarget?.name || sanitizeShortLabel((body as any).targetName, 48) || 'حاسبة محددة';

    const message = await appendLanChatMessageSql({
      senderWorkstationId: actorWsId,
      senderDeviceId: caller.deviceId,
      senderName,
      senderRole,
      targetDeviceId,
      targetName,
      text: String((body as any).text ?? ''),
      sampleId: typeof (body as any).sampleId === 'string' ? (body as any).sampleId : undefined,
      sampleNumber: (body as any).sampleNumber,
      urgent: Boolean((body as any).urgent),
    });

    // Zero-PHI SSE ping: carries NO message body or PHI; receivers fetch authenticated /api/network/chat
    broadcastEvent('CHAT', 'CREATE', message.id, {
      targetDeviceId: message.targetDeviceId,
      senderDeviceId: message.senderDeviceId,
      urgent: Boolean(message.urgent),
      actorWorkstationId: actorWsId,
    });

    return NextResponse.json({ success: true, message }, { status: 201 });
  } catch (err: any) {
    return safeApiErrorResponse(err, err?.message || 'تعذر إرسال الرسالة', {
      logTag: 'LanChatPOST',
      allowSafeMessage: true,
    });
  }
}
