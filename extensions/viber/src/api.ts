/**
 * Viber Bot API client
 * @see https://developers.viber.com/docs/api/rest-bot-api/
 */

const VIBER_API_BASE = "https://chatapi.viber.com/pa";

export type ViberFetch = (input: string, init?: RequestInit) => Promise<Response>;

export type ViberApiResponse<T = unknown> = {
  status: number;
  status_message: string;
} & T;

export type ViberAccountInfo = {
  id: string;
  name: string;
  uri: string;
  icon?: string;
  background?: string;
  category?: string;
  subcategory?: string;
  location?: { lat: number; lon: number };
  country?: string;
  webhook?: string;
  event_types?: string[];
  subscribers_count?: number;
  members?: Array<{ id: string; name: string; avatar?: string; role: string }>;
};

export type ViberUserDetails = {
  id: string;
  name: string;
  avatar?: string;
  country?: string;
  language?: string;
  api_version?: number;
};

export type ViberSender = {
  id: string;
  name: string;
  avatar?: string;
  country?: string;
  language?: string;
  api_version?: number;
};

export type ViberMessage = {
  type: "text" | "picture" | "video" | "file" | "sticker" | "contact" | "url" | "location";
  text?: string;
  media?: string;
  thumbnail?: string;
  file_name?: string;
  size?: number;
  duration?: number;
  sticker_id?: number;
  contact?: { name: string; phone_number: string };
  location?: { lat: number; lon: number };
};

export type ViberCallback = {
  event:
    | "delivered"
    | "seen"
    | "failed"
    | "subscribed"
    | "unsubscribed"
    | "conversation_started"
    | "message"
    | "webhook";
  timestamp: number;
  chat_hostname?: string;
  message_token?: number;
  user_id?: string;
  sender?: ViberSender;
  message?: ViberMessage;
  user?: ViberSender;
  type?: string;
  context?: string;
  subscribed?: boolean;
  desc?: string;
};

export type ViberSendMessageParams = {
  receiver: string;
  type: "text" | "picture" | "video" | "file" | "url";
  text?: string;
  media?: string;
  thumbnail?: string;
  file_name?: string;
  size?: number;
  duration?: number;
  sender?: { name: string; avatar?: string };
};

export type ViberSetWebhookParams = {
  url: string;
  event_types?: string[];
  send_name?: boolean;
  send_photo?: boolean;
};

export class ViberApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly statusMessage: string,
  ) {
    super(message);
    this.name = "ViberApiError";
  }
}

/**
 * Call the Viber Bot API
 */
export async function callViberApi<T = unknown>(
  method: string,
  token: string,
  body?: Record<string, unknown>,
  options?: { timeoutMs?: number; fetch?: ViberFetch },
): Promise<ViberApiResponse<T>> {
  const url = `${VIBER_API_BASE}/${method}`;
  const controller = new AbortController();
  const timeoutId = options?.timeoutMs
    ? setTimeout(() => controller.abort(), options.timeoutMs)
    : undefined;
  const fetcher = options?.fetch ?? fetch;

  try {
    const response = await fetcher(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Viber-Auth-Token": token,
      },
      body: body ? JSON.stringify(body) : JSON.stringify({}),
      signal: controller.signal,
    });

    const data = (await response.json()) as ViberApiResponse<T>;

    if (data.status !== 0) {
      throw new ViberApiError(
        data.status_message ?? `Viber API error: ${method}`,
        data.status,
        data.status_message,
      );
    }

    return data;
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
  }
}

/**
 * Get account info (validates token and returns bot details)
 */
export async function getAccountInfo(
  token: string,
  timeoutMs?: number,
  fetcher?: ViberFetch,
): Promise<ViberApiResponse<ViberAccountInfo>> {
  return callViberApi<ViberAccountInfo>("get_account_info", token, undefined, {
    timeoutMs,
    fetch: fetcher,
  });
}

/**
 * Get user details by user ID
 */
export async function getUserDetails(
  token: string,
  userId: string,
  fetcher?: ViberFetch,
): Promise<ViberApiResponse<{ user: ViberUserDetails }>> {
  return callViberApi<{ user: ViberUserDetails }>(
    "get_user_details",
    token,
    { id: userId },
    {
      fetch: fetcher,
    },
  );
}

/**
 * Send a message to a user
 */
export async function sendMessage(
  token: string,
  params: ViberSendMessageParams,
  fetcher?: ViberFetch,
): Promise<ViberApiResponse<{ message_token: number }>> {
  return callViberApi<{ message_token: number }>("send_message", token, params, { fetch: fetcher });
}

/**
 * Set webhook URL for receiving updates
 */
export async function setWebhook(
  token: string,
  params: ViberSetWebhookParams,
  fetcher?: ViberFetch,
): Promise<ViberApiResponse<{ event_types: string[] }>> {
  return callViberApi<{ event_types: string[] }>("set_webhook", token, params, { fetch: fetcher });
}

/**
 * Remove webhook (set empty URL)
 */
export async function removeWebhook(
  token: string,
  fetcher?: ViberFetch,
): Promise<ViberApiResponse<{ event_types: string[] }>> {
  return callViberApi<{ event_types: string[] }>(
    "set_webhook",
    token,
    { url: "" },
    {
      fetch: fetcher,
    },
  );
}
