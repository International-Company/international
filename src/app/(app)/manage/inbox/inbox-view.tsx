'use client';

import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  ChevronsLeft,
  ChevronsRight,
  ArrowLeft,
  AtSign,
  BadgeDollarSign,
  ChevronDown,
  ChevronUp,
  Copy,
  Archive,
  Forward,
  Mic,
  MoreVertical,
  Pin,
  Tag,
  Zap,
  Info,
  Smile,
  SmilePlus,
  Eye,
  EyeOff,
  Users,
  UserPlus,
  Headset,
  ExternalLink,
  FileText,
  ImagePlus,
  MessageSquarePlus,
  Pencil,
  QrCode,
  Reply,
  Search,
  SendHorizontal,
  Smartphone,
  Trash2,
  Unlink,
  X,
  MapPin,
  Paperclip,
  UserRound,
  CheckCircle2,
  Clock,
  RotateCcw,
} from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import type { TranslateFn } from '@/i18n/translate';
import { wordsMatch } from '@/lib/arabic-search';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { mentionName, typingMention, type Mention } from '@/modules/whatsapp/mentions';
import { FILE_TYPES, MAX_FILE, sendable } from '@/modules/whatsapp/outgoing-file';
import { refusalOf, wasRefused } from '@/modules/whatsapp/send-ack';
import { ConfirmDialog, Dialog, useToast } from '@/ui/overlay';
import { isVeiled, searchable, shownPhone as phoneOf } from '@/lib/veiled-phone';
import type { InboxRights } from '@/core/security/inbox-access';
import { PhoneWithCountry } from '@/ui/phone-country';
import { Badge, Button, Card, EmptyState, PageHeader, Skeleton } from '@/ui/primitives';
import { Field, Input, Textarea } from '@/ui/form';
import { shrinkPhoto } from '@/ui/proof-photo';
import { checkingLate, networkLabel, NoticePanel, STATUS_STYLE, type NoticeLine } from './notice-panel';
import { CustomerPanel } from './customer-panel';
import {
  Avatar,
  clockOf,
  colourOf,
  dayChip,
  dayKeyOf,
  EMOJIS,
  EmojiSheet,
  Lightbox,
  listTime,
  PhotoViewer,
  type ViewerPhoto,
  Mentioned,
  QUICK_REACTIONS,
  Ticks,
} from './chat-ui';
import {
  ChatMenu,
  fillReply,
  HideDialog,
  type InboxPerson,
  LabelsDialog,
  matchReplies,
  RepliesDialog,
  ReplyPicker,
  type ChatMark,
  type Organisation,
  type QuickReply,
} from './organise-ui';
import { InfoDialog } from './info-dialog';
import { NewGroupDialog, type Members } from './group-people';
import { GroupCustomerChip } from './group-customer';

interface ChatRow {
  id: string;
  phone: string | null;
  /** The customer's record name, else the name they go by on WhatsApp. */
  name: string | null;
  unread: number;
  lastMessageAt: string;
  lastText: string;
  awaiting: boolean;
  /** A group the number is in, rather than one person. */
  group?: boolean;
  /** The last message was ours, and how far it got. */
  lastFromMe?: boolean;
  lastAck?: number | null;
  /** In a group: who wrote the last of it, and how many unread mention the company's number. */
  lastAuthor?: string | null;
  mentioned?: number;
  /** On the teller's own number: where it stands, and since when the customer has waited. */
  status?: ChatStatus;
  waitingSince?: string | null;
  /** Kept from the staff: told only to the manager, who alone sees it. */
  hidden?: boolean;
  /** From whom, when not from all of them. */
  hiddenFrom?: string[];
}

type ChatStatus = 'OPEN' | 'PENDING' | 'DONE';

/** A word of an old message found by the search, and the conversation it is in. */
interface MessageHit {
  messageId: string;
  chatId: string;
  phone: string | null;
  name: string | null;
  group: boolean;
  fromMe: boolean;
  text: string;
  createdAt: string;
}

/** How long a customer has waited, short enough for the list: 5 د, 2 س, 3 ي. */
function waitedFor(since: string, now: number, t: TranslateFn) {
  const minutes = Math.max(0, Math.floor((now - new Date(since).getTime()) / 60_000));
  if (minutes < 60) return { minutes, short: t('inbox.wait.min', { count: minutes }) };
  if (minutes < 24 * 60) return { minutes, short: t('inbox.wait.hour', { count: Math.floor(minutes / 60) }) };
  return { minutes, short: t('inbox.wait.day', { count: Math.floor(minutes / (24 * 60)) }) };
}

interface Message {
  id: string;
  role: 'customer' | 'bot' | 'staff';
  text: string;
  authorName: string | null;
  /** A file that came with it, and what kind. */
  imageId?: string | null;
  mediaKind?: 'image' | 'audio' | 'video' | 'document' | 'sticker' | null;
  /** A document's own name. */
  fileName?: string | null;
  /** In a group: the writer's address, and whom the words mention. */
  authorJid?: string | null;
  mentions?: Mention[];
  /** The message of the conversation it answered. */
  quotedId?: string | null;
  /** Whether it can be answered by quoting it. */
  quotable?: boolean;
  /** Its words were changed after it went; it was deleted for the customer. */
  edited?: boolean;
  deleted?: boolean;
  /** One of ours: how far it got — 2 sent, 3 delivered, 4 read. */
  ack?: number | null;
  /** The reactions on it, and whether one can be put. */
  reactions?: { emoji: string; count: number; mine: boolean }[];
  reactable?: boolean;
  /** What may still be done to it: WhatsApp allows each only for a while. */
  editable?: boolean;
  deletable?: boolean;
  createdAt: string;
}

interface Thread {
  id: string;
  phone: string | null;
  name: string | null;
  group?: boolean;
  /** The first message not read before this opening. */
  newFrom?: string | null;
  messages: Message[];
}

/** What is being written in a conversation, kept while another is open. */
interface Writing {
  draft: string;
  photo: { data: string; preview: string } | null;
  file: { name: string; data: string; size: number } | null;
  quote: Message | null;
  mentions: Mention[];
}
const BLANK: Writing = { draft: '', photo: null, file: null, quote: null, mentions: [] };

const sizeOf = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** A file in a message: a photo to open, a sound or video to play, a document to save. */
function MediaView({
  message,
  onOpen,
  meta,
}: {
  message: Message;
  onOpen: (src: string) => void;
  /** The time and ticks, laid on the photo when it has no words. */
  meta?: ReactNode;
}) {
  const { t } = useLocale();
  const src = `/api/inbox/images/${message.imageId}`;
  switch (message.mediaKind) {
    case 'sticker':
      // As WhatsApp draws one: the sticker alone, the time on its corner.
      return (
        <span className="relative mb-0.5 block w-fit">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt={t('inbox.kind.sticker')} loading="lazy" className="size-36 object-contain drop-shadow-sm" />
          {meta && (
            <span className="absolute bottom-1 end-1 rounded-full bg-black/45 px-1.5 py-0.5 text-[11px] leading-none text-white">
              {meta}
            </span>
          )}
        </span>
      );
    case 'audio':
      return <audio controls preload="none" src={src} className="mb-1 h-10 w-64 max-w-full" />;
    case 'video':
      return (
        <video
          controls
          preload="metadata"
          src={src}
          className="-mx-1 -mt-0.5 mb-1 max-h-72 w-full rounded-xl bg-black"
        />
      );
    case 'document':
      return (
        <a
          href={src}
          className="mb-1 flex items-center gap-2 rounded-md bg-black/5 px-3 py-2.5 text-sm font-medium hover:underline dark:bg-white/5"
        >
          <FileText className="size-5 shrink-0" />
          <bdi className="min-w-0 break-words">{message.fileName ?? t('inbox.document')}</bdi>
        </a>
      );
    default:
      return (
        <button
          type="button"
          onClick={() => onOpen(src)}
          className="group/photo relative -mx-1 -mt-0.5 mb-1 block w-[calc(100%+0.5rem)] overflow-hidden rounded-md bg-black/5 dark:bg-white/5"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={src}
            alt={t('inbox.photo')}
            loading="lazy"
            className="max-h-80 min-h-32 w-full min-w-[14rem] object-cover transition duration-300 group-hover/photo:scale-[1.02] group-hover/photo:brightness-95"
          />
          {meta && (
            <span className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-end bg-gradient-to-t from-black/55 to-transparent px-2 pb-1.5 pt-6 text-[11px] text-white">
              {meta}
            </span>
          )}
        </button>
      );
  }
}

const KIND_ICON: Record<string, string> = { image: '📷', audio: '🎤', video: '🎥', document: '📄', sticker: '🏷️' };

const MAP_LINK = /https:\/\/maps\.google\.com\/\?q=(-?[\d.]+),(-?[\d.]+)/;

/**
 * A message's words, drawn as WhatsApp draws what they stand for: a place as a
 * map card, a contact as a card with its number, a file that never arrived as
 * a plain note rather than a lone clip.
 */
function MessageWords({ text, term, mentions }: { text: string; term: string; mentions?: Mention[] }) {
  const { t } = useLocale();
  const toast = useToast();
  const trimmed = text.trim();

  // A file the phone had and this screen never got: said, not drawn as a clip.
  if (trimmed === '📎') {
    return (
      <span className="inline-flex items-center gap-1.5 italic wa-meta">
        <Paperclip className="size-3.5" />
        {t('inbox.fileMissing')}
      </span>
    );
  }
  if (trimmed.startsWith('📎 ')) {
    return (
      <span className="wa-copy whitespace-pre-wrap break-words">
        <span className="mb-1 flex items-center gap-1.5 text-[12px] italic wa-meta">
          <Paperclip className="size-3.5" />
          {t('inbox.fileMissing')}
        </span>
        <Mentioned text={trimmed.slice(2).trim()} term={term} mentions={mentions} />
      </span>
    );
  }

  const place = trimmed.startsWith('📍') ? MAP_LINK.exec(trimmed) : null;
  if (place) {
    const name = trimmed.split('\n')[0]!.replace('📍', '').trim();
    return (
      <a
        href={place[0]}
        target="_blank"
        rel="noopener noreferrer"
        className="-mx-1 -mt-0.5 mb-1 block w-[calc(100%+0.5rem)] min-w-[14rem] overflow-hidden rounded-md bg-black/5 hover:opacity-90 dark:bg-white/5"
      >
        <span className="flex h-24 items-center justify-center bg-[linear-gradient(135deg,#d7ecd9_0%,#cfe3f5_100%)] dark:bg-[linear-gradient(135deg,#1f3a2a_0%,#1d3047_100%)]">
          <MapPin className="size-10 fill-red-500 text-red-700 drop-shadow" />
        </span>
        <span className="block px-2.5 py-2">
          <span className="block truncate text-sm font-semibold">{name || t('inbox.location')}</span>
          <span className="block text-[11px] text-sky-700 dark:text-sky-300">{t('inbox.openMap')}</span>
        </span>
      </a>
    );
  }

  if (trimmed.startsWith('👤')) {
    const cards = trimmed.split(/\n\s*\n/).map((block) => {
      const [first = '', number = ''] = block.split('\n');
      return { name: first.replace('👤', '').trim(), number: number.trim() };
    });
    return (
      <span className="-mx-1 -mt-0.5 mb-1 block min-w-[14rem] space-y-1">
        {cards.map((card, index) => (
          <span key={index} className="flex items-center gap-2.5 rounded-md bg-black/5 px-2.5 py-2 dark:bg-white/5">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[#dfe5e7] text-[#8696a0] dark:bg-[#374248]">
              <UserRound className="size-6" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">{card.name || t('inbox.contact')}</span>
              {card.number && <span className="block font-mono text-[12px] wa-meta ltr-content">+{card.number.replace(/^\+/, '')}</span>}
            </span>
            {card.number && (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  void navigator.clipboard?.writeText(card.number);
                  toast.success(t('inbox.copied'));
                }}
                className="inline-flex size-8 shrink-0 items-center justify-center rounded-full text-[#00a884] hover:bg-black/5 dark:hover:bg-white/10"
                aria-label={t('inbox.copy')}
              >
                <Copy className="size-4" />
              </button>
            )}
          </span>
        ))}
      </span>
    );
  }

  return (
    <span className="wa-copy whitespace-pre-wrap break-words">
      <Mentioned text={text} term={term} mentions={mentions} />
    </span>
  );
}

/** A quoted message, as WhatsApp shows one above an answer. */
function QuoteLine({
  message,
  onClose,
  onJump,
}: {
  message: Message | null;
  onClose?: () => void;
  /** Tapped: the conversation goes to the message quoted. */
  onJump?: () => void;
}) {
  const { t } = useLocale();
  const photo = message?.imageId && (message.mediaKind ?? 'image') === 'image' && !message.deleted;
  return (
    <div
      role={onJump ? 'button' : undefined}
      tabIndex={onJump ? 0 : undefined}
      title={onJump ? t('inbox.quoteJump') : undefined}
      onClick={
        onJump
          ? (event) => {
              event.stopPropagation();
              onJump();
            }
          : undefined
      }
      onKeyDown={
        onJump
          ? (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onJump();
              }
            }
          : undefined
      }
      className={`mb-1 flex items-stretch gap-2 overflow-hidden rounded-md border-s-4 bg-black/5 ps-2 text-xs dark:bg-white/5 ${
        onJump ? 'cursor-pointer transition hover:bg-black/10 dark:hover:bg-white/10' : ''
      }`}
      style={{ borderInlineStartColor: colourOf(message?.authorName ?? message?.role ?? '') }}
    >
      <span className="min-w-0 flex-1 py-1">
        <span className="block font-semibold" style={{ color: colourOf(message?.authorName ?? message?.role ?? '') }}>
          {message ? (message.authorName ?? t(`inbox.role.${message.role}`)) : t('inbox.quoteEarlier')}
        </span>
        {message && (
          <span className="line-clamp-2 wa-meta">
            {message.mediaKind && !message.text && <span className="me-1">{KIND_ICON[message.mediaKind] ?? ''}</span>}
            {message.text || (message.mediaKind ? t(`inbox.kind.${message.mediaKind}`) : '')}
          </span>
        )}
      </span>
      {photo && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`/api/inbox/images/${message!.imageId}`} alt="" loading="lazy" className="size-12 shrink-0 self-center object-cover" />
      )}
      {onClose && (
        <button
          type="button"
          aria-label={t('inbox.quoteCancel')}
          onClick={onClose}
          className="inline-flex size-6 shrink-0 items-center justify-center self-center rounded-full text-content-secondary hover:bg-surface"
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
}

const when = (value: string) =>
  new Intl.DateTimeFormat('en-GB', { dateStyle: 'short', timeStyle: 'short' }).format(
    new Date(value),
  );

/** A person nothing was taken from. */
const ALL: InboxRights = { numbers: true, reply: true, media: true, start: true, edit: true, forward: true, groups: true, profile: true, notices: true };

/**
 * One list of conversations and the one open beside it: the private number's,
 * which everyone with the inbox shares, or the teller's own number's, which is
 * theirs alone. `base` is where each is read and written.
 */
function Conversations({
  base,
  tabs,
  listTop,
  hint,
  readOnly = false,
  groupsApi,
  notices: withNotices = false,
  canPay = true,
  canShare = false,
  canHide = false,
  canGroup = false,
  customerLinks,
  monitor = false,
  may = ALL,
}: {
  base: string;
  tabs: ReactNode;
  listTop?: ReactNode;
  /** What an answer from here does, under the box. */
  hint: string;
  /** Watching another number: read, never answered from here. */
  readOnly?: boolean;
  /** Where the number's groups are listed and followed, when it has any to offer. */
  groupsApi?: string;
  /** Remittance notices taken from the conversations and checked with agents: one's own number only. */
  notices?: boolean;
  /** Whether the money of a remittance is recorded from here: not by the inquiries desk. */
  canPay?: boolean;
  /** May offer a quick reply to the whole office. */
  canShare?: boolean;
  /** May keep a conversation from the staff: the manager. */
  canHide?: boolean;
  /** May make groups and add people to them: the supervisor and the manager. */
  canGroup?: boolean;
  /** The company number's groups show whose customer's they are; `link` when this person may change it. */
  customerLinks?: { link: boolean };
  /** Shows who waits on an answer and who has waited too long, above the list: the inquiries desk. */
  monitor?: boolean;
  /** What the manager lets this person do here; the server refuses the rest whatever the screen shows. */
  may?: InboxRights;
}) {
  const { t } = useLocale();
  /** Nothing is written from here: another's number watched, or no right to answer. */
  const silent = readOnly || !may.reply;
  const toast = useToast();
  const { locale } = useLocale();
  const [rows, setRows] = useState<ChatRow[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [thread, setThread] = useState<Thread | null>(null);
  const [query, setQuery] = useState('');
  /** The list: every conversation, those waiting on an answer, or the groups. */
  /** The list: people, people waiting on an answer, or the groups — never the two mixed. */
  const [listView, setListView] = useState<'people' | 'waiting' | 'groups' | 'notices'>('people');
  /** The remittance notices, and the one open beside the conversation. */
  const [noticeRows, setNoticeRows] = useState<NoticeLine[]>([]);
  const [activeNotice, setActiveNoticeRaw] = useState<string | null>(null);
  /** The list of chats put away by the teller, to give the conversation the room; remembered. */
  const [listFolded, setListFolded] = useState(false);
  /** Put away by itself while a remittance is open beside the conversation on a screen without room for three. */
  const [autoFolded, setAutoFolded] = useState(false);
  useEffect(() => {
    try {
      setListFolded(window.localStorage.getItem('ifms.inbox.listFolded') === '1');
    } catch {
      // Not remembered: open, as before.
    }
  }, []);
  // A remittance opened where three columns do not fit: the list steps aside, and comes back when it closes.
  useEffect(() => {
    if (activeNotice && window.innerWidth < 1536) setAutoFolded(true);
    if (!activeNotice) setAutoFolded(false);
  }, [activeNotice]);
  const foldList = (folded: boolean) => {
    setListFolded(folded);
    setAutoFolded(false);
    try {
      window.localStorage.setItem('ifms.inbox.listFolded', folded ? '1' : '0');
    } catch {
      // Not remembered: this visit still keeps it.
    }
  };
  /** Who the open conversation is with, beside it. */
  const [profileOpen, setProfileOpen] = useState(false);
  const setActiveNotice = (id: string | null) => {
    setActiveNoticeRaw(id);
    if (id) setProfileOpen(false);
  };
  const [noticeNow, setNoticeNow] = useState(() => Date.now());
  const loadNotices = useCallback(async () => {
    if (!withNotices) return;
    try {
      setNoticeRows(await api.get<NoticeLine[]>('/api/inbox/mine/notices'));
      setNoticeNow(Date.now());
    } catch {
      // The notices are a side of the inbox: the conversations go on without them.
    }
  }, [withNotices]);
  useEffect(() => {
    void loadNotices();
    const timer = setInterval(() => {
      if (!document.hidden) void loadNotices();
    }, 15_000);
    return () => clearInterval(timer);
  }, [loadNotices]);
  /** A customer's photo taken as a remittance notice, and opened beside the conversation. */
  const takeNotice = async (messageId: string) => {
    try {
      const { id } = await api.post<{ id: string }>('/api/inbox/mine/notices', { messageId });
      setActiveNotice(id);
      void loadNotices();
    } catch (cause) {
      toast.error(
        t('errors.title'),
        cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'),
      );
    }
  };
  /** A remittance the customer sends, opened from their conversation beside it. */
  const openOutgoing = async (chatId: string) => {
    try {
      const { id } = await api.post<{ id: string }>('/api/inbox/mine/notices', { chatId, direction: 'OUT' });
      setProfileOpen(false);
      setActiveNotice(id);
      void loadNotices();
    } catch (cause) {
      toast.error(
        t('errors.title'),
        cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'),
      );
    }
  };
  const checkingCount = noticeRows.filter((row) => row.status === 'CHECKING' || row.status === 'NEW').length;
  // Come from the remittance board: that notice, beside its conversation.
  useEffect(() => {
    if (!withNotices) return;
    const params = new URLSearchParams(window.location.search);
    const notice = params.get('notice');
    const chat = params.get('chat');
    if (!notice) return;
    setListView('notices');
    if (chat) setSelected(chat);
    setActiveNotice(notice);
    const url = new URL(window.location.href);
    url.searchParams.delete('notice');
    url.searchParams.delete('chat');
    window.history.replaceState(window.history.state, '', url);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [withNotices]);
  // Come from a work log: that conversation alone.
  useEffect(() => {
    const url = new URL(window.location.href);
    const chat = url.searchParams.get('chat');
    if (!chat || url.searchParams.get('notice')) return;
    setSelected(chat);
    url.searchParams.delete('chat');
    window.history.replaceState(window.history.state, '', url);
  }, []);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [photo, setPhoto] = useState<{ data: string; preview: string } | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [starting, setStarting] = useState(false);
  const [fresh, setFresh] = useState({ open: false, phone: '', text: '' });
  const [quote, setQuote] = useState<Message | null>(null);
  const [file, setFile] = useState<Writing['file']>(null);
  /** Where the cursor is in the box, for the @ being typed at it. */
  const [cursor, setCursor] = useState(0);
  /** Whom the «@name»s in the box stand for. */
  const [mentions, setMentions] = useState<Mention[]>([]);
  /*
   * What is being written belongs to its conversation: put aside when another
   * is opened, and back in the box on return — never lost, and never sent to
   * the one opened meanwhile.
   */
  const writing = useRef<Writing>(BLANK);
  useLayoutEffect(() => {
    writing.current = { draft, photo, file, quote, mentions };
  }, [draft, photo, file, quote, mentions]);
  const drafts = useRef(new Map<string, Writing>());
  /** The same, for the list to show. */
  const [unsent, setUnsent] = useState<Record<string, string>>({});
  const showUnsent = useCallback(() => {
    setUnsent(Object.fromEntries([...drafts.current].map(([id, kept]) => [id, kept.draft.trim() || kept.file?.name || '📷'])));
  }, []);
  const take = useCallback((next: Writing) => {
    writing.current = next;
    setDraft(next.draft);
    setPhoto(next.photo);
    setFile(next.file);
    setQuote(next.quote);
    setMentions(next.mentions);
    setCursor(next.draft.length);
  }, []);
  /** Where reading had got to when the conversation was opened: its line stays while it is. */
  const [newFrom, setNewFrom] = useState<{ chat: string; id: string | null } | null>(null);
  /** A sent message being put right: its new words, or about to be deleted. */
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [deleting, setDeleting] = useState<Message | null>(null);
  const [changing, setChanging] = useState(false);
  /** The number's groups, to follow one and open it: null while the sheet is shut. */
  const [numberGroups, setNumberGroups] = useState<
    { chat: string; name: string; size: number; followed: boolean }[] | null | 'loading'
  >(null);
  const [groupQuery, setGroupQuery] = useState('');
  const [following, setFollowing] = useState<string | null>(null);
  /** A group being made. */
  const [makingGroup, setMakingGroup] = useState(false);

  const openGroups = async () => {
    if (!groupsApi) return;
    setNumberGroups('loading');
    setGroupQuery('');
    try {
      setNumberGroups(await api.get(groupsApi));
    } catch (cause) {
      failure(cause);
      setNumberGroups(null);
    }
  };

  /** Followed and opened: what is written in it from now on reaches the inbox. */
  const follow = async (chat: string, on: boolean) => {
    if (!groupsApi) return;
    setFollowing(chat);
    try {
      const result = await api.post<{ id: string | null }>(groupsApi, { chat, follow: on });
      if (on && result.id) {
        setNumberGroups(null);
        setListView('groups');
        openChat(result.id);
        toast.success(t('inbox.groupFollowed'));
      } else {
        setNumberGroups((current) =>
          Array.isArray(current) ? current.map((group) => (group.chat === chat ? { ...group, followed: false } : group)) : current,
        );
        toast.success(t('inbox.groupUnfollowed'));
      }
      void load();
    } catch (cause) {
      failure(cause);
    } finally {
      setFollowing(null);
    }
  };

  /** Everyone else in a customer's conversation right now, by the customer's number. */
  const [busy, setBusy] = useState<Map<string, { name: string; typing: boolean }>>(new Map());
  const scroller = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  // On a phone Enter is a new line, as in WhatsApp there; the button sends.
  const [touch, setTouch] = useState(false);
  useEffect(() => {
    setTouch(window.matchMedia('(pointer: coarse)').matches);
  }, []);

  const failure = useCallback(
    (cause: unknown) =>
      toast.error(
        t('errors.title'),
        cause instanceof ApiError
          ? say(t, cause.messageKey, cause.params) || cause.message
          : t('errors.generic'),
      ),
    [toast, t],
  );

  const load = useCallback(async () => {
    try {
      setRows(await api.get<ChatRow[]>(base));
    } catch (cause) {
      failure(cause);
      setRows((current) => current ?? []);
    }
  }, [failure, base]);

  /*
   * Conversations already read, kept on the screen: one opened again shows at
   * once and is brought up to date behind it, as WhatsApp itself does. Each is
   * as it was last read, and is never shown for longer than that reading takes.
   */
  const threads = useRef(new Map<string, { thread: Thread; at: number }>());
  const asking = useRef(new Set<string>());
  /** The conversation open now — a reading that comes back for another is kept, not shown. */
  const openNow = useRef<string | null>(null);
  useEffect(() => {
    threads.current.clear();
  }, [base]);

  const read = useCallback(
    async (id: string) => {
      try {
        const fresh = await api.get<Thread>(`${base}/${id}`);
        threads.current.set(id, { thread: fresh, at: Date.now() });
        if (openNow.current !== id) return;
        setNewFrom((current) => (current?.chat === id ? current : { chat: id, id: fresh.newFrom ?? null }));
        // Asked every few seconds: unchanged, the conversation is not drawn again.
        setThread((current) =>
          current && current.id === fresh.id && JSON.stringify(current) === JSON.stringify(fresh) ? current : fresh,
        );
      } catch (cause) {
        if (openNow.current !== id) return;
        // Gone from this person's inbox — hidden by the manager while it was open: closed, said once.
        if (cause instanceof ApiError && cause.status === 404) {
          threads.current.delete(id);
          openNow.current = null;
          setSelected(null);
          setThread(null);
          take(BLANK);
        }
        failure(cause);
      }
    },
    [failure, base, take],
  );

  /** Read ahead — the mouse over it, a finger on it — without marking it read. */
  const readAhead = useCallback(
    (id: string) => {
      const kept = threads.current.get(id);
      if ((kept && Date.now() - kept.at < 20_000) || asking.current.has(id) || openNow.current === id) return;
      asking.current.add(id);
      const started = Date.now();
      void api
        .get<Thread>(`${base}/${id}?peek=1`)
        .then((fresh) => {
          // Not over a reading that came back meanwhile, which is newer.
          if ((threads.current.get(id)?.at ?? 0) < started) threads.current.set(id, { thread: fresh, at: Date.now() });
        })
        .catch(() => undefined)
        .finally(() => asking.current.delete(id));
    },
    [base],
  );

  /** What is in the box, kept for the conversation it was written in. */
  const putAside = useCallback(() => {
    const id = openNow.current;
    if (!id) return;
    const now = writing.current;
    if (now.draft.trim() || now.photo || now.file) drafts.current.set(id, now);
    else drafts.current.delete(id);
  }, []);
  /** An answer gone: the box emptied, or what was put aside of it when another conversation is open by now. */
  const gone = (next: Thread) => {
    threads.current.set(next.id, { thread: next, at: Date.now() });
    if (openNow.current === next.id) {
      setThread(next);
      setNewFrom({ chat: next.id, id: null });
      take(BLANK);
    } else {
      drafts.current.delete(next.id);
      showUnsent();
    }
  };

  /** A conversation opened: at once from what was read before, then read afresh. */
  const openChat = useCallback(
    (id: string) => {
      if (openNow.current !== id) {
        putAside();
        take(drafts.current.get(id) ?? BLANK);
        drafts.current.delete(id);
        showUnsent();
        setNewFrom(null);
      }
      openNow.current = id;
      setSelected(id);
      setThread(threads.current.get(id)?.thread ?? null);
    },
    [putAside, showUnsent, take],
  );
  /** Back to the list, on a phone. */
  const closeChat = () => {
    putAside();
    take(BLANK);
    showUnsent();
    setNewFrom(null);
    openNow.current = null;
    setSelected(null);
  };

  const readBusy = useCallback((list: { phone: string; name: string; typing: boolean }[]) => {
    const map = new Map<string, { name: string; typing: boolean }>();
    for (const entry of list) {
      const known = map.get(entry.phone);
      // Two in one conversation: whoever is typing is the one to say.
      if (!known || entry.typing) map.set(entry.phone, { name: entry.name, typing: entry.typing });
    }
    setBusy(map);
  }, []);

  // Who is where: asked every few seconds, so a taken conversation shows before it is answered twice.
  useEffect(() => {
    const ask = () =>
      void api
        .get<{ phone: string; name: string; typing: boolean }[]>('/api/inbox/presence')
        .then(readBusy)
        .catch(() => undefined);
    ask();
    const timer = setInterval(() => {
      if (!document.hidden) ask();
    }, 6_000);
    return () => clearInterval(timer);
  }, [readBusy]);

  /*
   * This conversation is open here: said to the others while it is, and whether
   * an answer is being typed. Watching another's number says nothing — the
   * watcher answers no one.
   */
  const openPhone = !silent && selected && thread?.id === selected ? thread.phone : null;
  const typingNow = draft.trim().length > 0 || photo !== null || file !== null;
  useEffect(() => {
    if (silent) return;
    const say = () =>
      void api
        .post<{ phone: string; name: string; typing: boolean }[]>('/api/inbox/presence', {
          phone: openPhone,
          typing: Boolean(openPhone) && typingNow,
        })
        .then(readBusy)
        .catch(() => undefined);
    say();
    if (!openPhone) return;
    const timer = setInterval(() => {
      if (!document.hidden) say();
    }, 15_000);
    return () => clearInterval(timer);
  }, [silent, openPhone, typingNow, readBusy]);
  // Leaving the page leaves the conversation.
  useEffect(() => {
    if (silent) return;
    return () => {
      void api.post('/api/inbox/presence', { phone: null, typing: false }).catch(() => undefined);
    };
  }, [silent]);

  useEffect(() => {
    void load();
    // A tab nobody is looking at asks nothing; it catches up when it is shown.
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 10_000);
    const shown = () => {
      if (!document.hidden) void load();
    };
    document.addEventListener('visibilitychange', shown);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', shown);
    };
  }, [load]);

  // On a phone the open conversation replaces the list: back from it, the list is where it was left.
  const listAt = useRef(0);
  useLayoutEffect(() => {
    if (selected || !window.matchMedia('(max-width: 767px)').matches) return;
    window.scrollTo(0, listAt.current);
    const keep = () => {
      listAt.current = window.scrollY;
    };
    window.addEventListener('scroll', keep, { passive: true });
    return () => window.removeEventListener('scroll', keep);
  }, [selected]);

  useEffect(() => {
    openNow.current = selected;
    if (!selected) return;
    void read(selected);
    const timer = setInterval(() => {
      if (!document.hidden) void read(selected);
    }, 5_000);
    return () => clearInterval(timer);
  }, [selected, read]);

  // The top of the list read ahead once it is first shown, a few at a time, so the first opened is already here.
  const warmed = useRef(false);
  useEffect(() => {
    if (warmed.current || !rows || rows.length === 0) return;
    warmed.current = true;
    const first = rows.slice(0, 8).map((row) => row.id);
    first.forEach((id, index) => setTimeout(() => readAhead(id), 300 + index * 250));
  }, [rows, readAhead]);

  // What the screen shows — an answer just sent, a message changed — is the copy kept.
  useEffect(() => {
    if (thread) threads.current.set(thread.id, { thread, at: Date.now() });
  }, [thread]);

  /** A photo opened over everything. */
  const [viewing, setViewing] = useState<string | null>(null);
  /** The message gone to from a quote or a photo, lit for a moment. */
  const [flash, setFlash] = useState<string | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const jumpTo = (messageId: string) => {
    const node = document.getElementById(`m-${messageId}`);
    if (!node) {
      toast.toast({ tone: 'neutral', title: t('inbox.quoteGone'), description: t('inbox.quoteGoneHint') });
      return;
    }
    node.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setFlash(messageId);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), 1_800);
  };
  /** On a touch screen: the message tapped, whose actions are shown beside it. */
  const [tapped, setTapped] = useState<string | null>(null);
  /** The message whose reactions are open, and the emoji sheet beside the box. */
  const [reactingTo, setReactingTo] = useState<string | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  /** A message being sent on to another conversation, and where. */
  const [forwarding, setForwarding] = useState<Message | null>(null);
  const [forwardQuery, setForwardQuery] = useState('');
  const [forwardingTo, setForwardingTo] = useState<string | null>(null);
  /*
   * How this person keeps the inbox: quick replies, labels, and which
   * conversations are pinned, archived or left unread. Not while watching
   * another's number — that is theirs to keep.
   */
  const scope = readOnly ? null : base === '/api/inbox/mine' ? 'teller' : base === '/api/inbox' ? 'bot' : null;
  const [org, setOrg] = useState<Organisation & { waitAlertMinutes?: number }>({ labels: [], marks: {} });
  const [replies, setReplies] = useState<QuickReply[]>([]);
  const [repliesOpen, setRepliesOpen] = useState(false);
  /** The office's information — a country, the USDT prices, our accounts — put in the box. */
  const [infoOpen, setInfoOpen] = useState(false);
  const [labelsOpen, setLabelsOpen] = useState(false);
  const [menuFor, setMenuFor] = useState<{ id: string; at: { top: number; bottom: number; left: number; right: number } } | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [labelFilter, setLabelFilter] = useState<string | null>(null);
  const [pickIndex, setPickIndex] = useState(0);
  useEffect(() => {
    if (!scope) return;
    void api.get<Organisation>(`/api/inbox/organise?scope=${scope}`).then(setOrg).catch(() => undefined);
    void api.get<QuickReply[]>('/api/inbox/replies').then(setReplies).catch(() => undefined);
  }, [scope]);
  const markOf = (id: string): ChatMark | undefined => org.marks[id];
  const markChat = async (chatId: string, change: Partial<Pick<ChatMark, 'pinned' | 'archived' | 'markedUnread' | 'labels'>>) => {
    setMenuFor(null);
    if (!scope) return;
    try {
      setOrg(await api.put<Organisation>('/api/inbox/organise', { scope, chatId, ...change }));
    } catch (cause) {
      failure(cause);
    }
  };
  /** The teller's own conversations only: open, waiting on the customer, done. */
  const canStatus = scope === 'teller';
  const setStatus = async (chatId: string, status: ChatStatus) => {
    setMenuFor(null);
    if (!canStatus) return;
    setRows((current) => current?.map((row) => (row.id === chatId ? { ...row, status } : row)) ?? current);
    try {
      await api.put(`/api/inbox/mine/${chatId}/status`, { status });
      if (status === 'DONE') toast.success(t('inbox.status.doneToast'));
    } catch (cause) {
      failure(cause);
    }
    void load();
  };
  /** Kept from everyone but the manager, or shown to them again. */
  const [hideFor, setHideFor] = useState<string | null>(null);
  const [staff, setStaff] = useState<InboxPerson[] | null>(null);
  useEffect(() => {
    if (!canHide) return;
    void api.get<InboxPerson[]>('/api/inbox/mine/hidden-staff').then(setStaff).catch(() => undefined);
    // Read again as the choice opens: someone may have been given the inbox since.
  }, [canHide, hideFor]);
  /** Whom a hidden conversation is kept from, in words. */
  const hiddenWords = (row: ChatRow) => {
    const names = (staff ?? [])
      .filter((person) => row.hiddenFrom?.includes(person.id))
      .map((person) => (locale === 'ar' ? person.nameAr : person.nameEn));
    if (!row.hiddenFrom?.length) return t('inbox.hide.badge');
    return names.length ? t('inbox.hide.badgeFrom', { names: names.join(locale === 'ar' ? '، ' : ', ') }) : t('inbox.hide.badgeSome');
  };
  const setHidden = async (chatId: string, hidden: boolean, from: string[] = []) => {
    setMenuFor(null);
    try {
      await api.put(`/api/inbox/mine/${chatId}/hidden`, { hidden, from });
      setRows((current) => current?.map((row) => (row.id === chatId ? { ...row, hidden, hiddenFrom: from } : row)) ?? current);
      setHideFor(null);
      toast.success(t(!hidden ? 'inbox.hide.shownToast' : from.length ? 'inbox.hide.hiddenSomeToast' : 'inbox.hide.hiddenToast'));
    } catch (cause) {
      failure(cause);
    }
    void load();
  };
  const [showDone, setShowDone] = useState(false);
  /** The clock the waits are counted by, moved on every half minute. */
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setTick(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const waitAlert = org.waitAlertMinutes ?? 10;
  /** Only those who have waited past it. */
  const [lateOnly, setLateOnly] = useState(false);
  const isLate = (row: ChatRow) =>
    row.awaiting &&
    !row.group &&
    (row.status ?? 'OPEN') === 'OPEN' &&
    Boolean(row.waitingSince) &&
    tick - new Date(row.waitingSince!).getTime() >= waitAlert * 60_000;
  /** Words found in old messages of the teller's own number, for what is typed in the search. */
  const [messageHits, setMessageHits] = useState<MessageHit[] | null>(null);
  /** A message found by the search, to be brought into view once its conversation opens. */
  const pendingJump = useRef<{ chatId: string; messageId: string } | null>(null);
  const lookedFor = query.trim();
  useEffect(() => {
    if (!canStatus || lookedFor.length < 2 || listView === 'notices') {
      setMessageHits(null);
      return;
    }
    let live = true;
    // Asked once the typing stops, not at every letter.
    const timer = setTimeout(() => {
      void api
        .get<MessageHit[]>(`/api/inbox/mine/search?q=${encodeURIComponent(lookedFor)}`)
        .then((hits) => live && setMessageHits(hits))
        .catch(() => live && setMessageHits([]));
    }, 350);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [canStatus, lookedFor, listView]);
  const saveReply = async (reply: { id?: string; shortcut: string; text: string; shared: boolean }) => {
    try {
      setReplies(await api.post<QuickReply[]>('/api/inbox/replies', reply));
      return true;
    } catch (cause) {
      failure(cause);
      return false;
    }
  };
  const removeReply = async (id: string) => {
    try {
      setReplies(await api.delete<QuickReply[]>(`/api/inbox/replies/${id}`));
    } catch (cause) {
      failure(cause);
    }
  };
  const saveLabel = async (label: { id?: string; name: string; color: string }) => {
    try {
      setOrg(await api.post<Organisation>('/api/inbox/labels', { scope, ...label }));
      return true;
    } catch (cause) {
      failure(cause);
      return false;
    }
  };
  const removeLabel = async (id: string) => {
    try {
      setOrg(await api.delete<Organisation>(`/api/inbox/labels/${id}?scope=${scope}`));
      if (labelFilter === id) setLabelFilter(null);
    } catch (cause) {
      failure(cause);
    }
  };
  // "/" at the start of the box: the replies it finds.
  const found = scope ? matchReplies(replies, draft) : null;
  useEffect(() => {
    setPickIndex(0);
  }, [draft]);
  const pickReply = (reply: QuickReply) => {
    setDraft(fillReply(reply.text, thread?.name ?? null));
    requestAnimationFrame(() => box.current?.focus());
  };

  /*
   * A voice note, recorded here and sent as the green note WhatsApp plays on
   * every phone; the server makes it Opus in Ogg, whatever the browser
   * recorded. Only from one's own number, which is what this inbox answers.
   */
  const canVoice = !silent && may.media && base === '/api/inbox/mine';
  const [recordingSince, setRecordingSince] = useState<number | null>(null);
  const [sendingVoice, setSendingVoice] = useState(false);
  const [, setVoiceTick] = useState(0);
  const recorder = useRef<MediaRecorder | null>(null);
  const voiceChunks = useRef<Blob[]>([]);
  const MAX_VOICE_MS = 3 * 60_000;
  useEffect(() => {
    if (recordingSince === null) return;
    const timer = setInterval(() => {
      setVoiceTick((tick) => tick + 1);
      if (Date.now() - recordingSince > MAX_VOICE_MS) void stopVoice(true);
    }, 500);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordingSince]);
  const startVoice = async () => {
    if (recorder.current || !navigator.mediaDevices?.getUserMedia) {
      if (!navigator.mediaDevices?.getUserMedia) toast.error(t('errors.title'), t('inbox.voice.noMic'));
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(
        (type) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type),
      );
      const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      voiceChunks.current = [];
      rec.ondataavailable = (event) => {
        if (event.data.size > 0) voiceChunks.current.push(event.data);
      };
      rec.start(250);
      recorder.current = rec;
      setRecordingSince(Date.now());
    } catch {
      toast.error(t('errors.title'), t('inbox.voice.noMic'));
    }
  };
  const stopVoice = (send: boolean) =>
    new Promise<void>((done) => {
      const rec = recorder.current;
      if (!rec) return done();
      recorder.current = null;
      setRecordingSince(null);
      rec.onstop = async () => {
        rec.stream.getTracks().forEach((track) => track.stop());
        const blob = new Blob(voiceChunks.current, { type: rec.mimeType || 'audio/webm' });
        voiceChunks.current = [];
        if (send && blob.size > 1500 && thread) {
          setSendingVoice(true);
          try {
            const voice = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
              reader.onerror = () => reject(reader.error);
              reader.readAsDataURL(blob);
            });
            const next = await api.post<Thread>(`${base}/${thread.id}`, { voice, ...(quote ? { quoteId: quote.id } : {}) });
            threads.current.set(next.id, { thread: next, at: Date.now() });
            if (openNow.current === next.id) {
              setThread(next);
              setQuote(null);
            }
            void load();
          } catch (cause) {
            failure(cause);
          } finally {
            setSendingVoice(false);
          }
        }
        done();
      };
      rec.stop();
    });
  // Leaving the conversation leaves the recording unsent.
  useEffect(() => {
    return () => {
      if (recorder.current) void stopVoice(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);
  const voiceClock = recordingSince
    ? (() => {
        const seconds = Math.floor((Date.now() - recordingSince) / 1000);
        return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
      })()
    : '';

  /** Looking for words in this conversation: what, and which of the places found is shown. */
  const [searchOpen, setSearchOpen] = useState(false);
  const [term, setTerm] = useState('');
  const [hit, setHit] = useState(0);

  /** A reaction put on, or the same one again taken off, as WhatsApp does. */
  const react = async (message: Message, emoji: string) => {
    setReactingTo(null);
    if (!thread) return;
    const current = message.reactions?.find((entry) => entry.mine)?.emoji ?? null;
    try {
      setThread(
        await api.patch<Thread>(`${base}/${thread.id}`, {
          messageId: message.id,
          react: current === emoji ? '' : emoji,
        }),
      );
    } catch (cause) {
      failure(cause);
    }
  };

  /** An emoji put where the cursor is in the box. */
  const putEmoji = (emoji: string) => {
    const field = box.current;
    const at = field?.selectionStart ?? draft.length;
    const end = field?.selectionEnd ?? at;
    setDraft((current) => current.slice(0, at) + emoji + current.slice(end));
    requestAnimationFrame(() => {
      field?.focus();
      field?.setSelectionRange(at + emoji.length, at + emoji.length);
    });
  };

  /** Sent on to another conversation: its words, and its photo when it has one. */
  const forwardTo = async (targetId: string) => {
    if (!forwarding || forwardingTo) return;
    setForwardingTo(targetId);
    try {
      let image: string | undefined;
      if (may.media && forwarding.imageId && (forwarding.mediaKind ?? 'image') === 'image') {
        const blob = await (await fetch(`/api/inbox/images/${forwarding.imageId}`)).blob();
        image = await shrinkPhoto(new File([blob], 'photo.jpg', { type: blob.type || 'image/jpeg' }));
      }
      await api.post(`${base}/${targetId}`, { text: forwarding.text, ...(image ? { image } : {}), ...(scope === 'teller' ? { forwarded: true } : {}) });
      toast.success(t('inbox.forwarded'));
      setForwarding(null);
      void load();
    } catch (cause) {
      failure(cause);
    } finally {
      setForwardingTo(null);
    }
  };

  const needle = term.trim().toLowerCase();
  const hits = needle
    ? (thread?.messages ?? []).filter((message) => !message.deleted && (message.text.toLowerCase().includes(needle) || wordsMatch(message.text, needle)))
    : [];
  const shownHit = hits.length ? hits[Math.min(hit, hits.length - 1)] : undefined;
  // The place found is brought into view, the newest first.
  useEffect(() => {
    if (!shownHit) return;
    document.getElementById(`m-${shownHit.id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [shownHit]);
  useEffect(() => {
    setHit(0);
  }, [needle]);
  useEffect(() => {
    setSearchOpen(false);
    setTerm('');
  }, [selected]);
  /** Whether the conversation is read at its end; when not, what came since waits under a button. */
  const atEnd = useRef(true);
  const [below, setBelow] = useState(0);
  const [nearEnd, setNearEnd] = useState(true);
  const toEnd = useCallback((smooth = false) => {
    const list = scroller.current;
    if (list) list.scrollTo({ top: list.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    atEnd.current = true;
    setNearEnd(true);
    setBelow(0);
  }, []);
  const onScroll = () => {
    const list = scroller.current;
    if (!list) return;
    atEnd.current = list.scrollHeight - list.scrollTop - list.clientHeight < 120;
    setNearEnd(atEnd.current);
    if (atEnd.current) setBelow(0);
  };

  // A conversation opens at its end.
  const openId = thread?.id;
  useEffect(() => {
    if (!openId) return;
    // Opened from a message the search found: that message, not the end.
    const jump = pendingJump.current?.chatId === openId ? pendingJump.current : null;
    if (jump) {
      const show = () => {
        const found = document.getElementById(`m-${jump.messageId}`);
        if (!found) return false;
        atEnd.current = false;
        setNearEnd(false);
        found.scrollIntoView({ block: 'center' });
        return true;
      };
      if (!show()) {
        // Older than what is kept here: the conversation opens at its end as usual.
        pendingJump.current = null;
        toEnd();
        return;
      }
      setFlash(jump.messageId);
      if (flashTimer.current) clearTimeout(flashTimer.current);
      flashTimer.current = setTimeout(() => setFlash(null), 2500);
      const later = [setTimeout(show, 400), setTimeout(() => (show(), (pendingJump.current = null)), 1200)];
      return () => later.forEach(clearTimeout);
    }
    toEnd();
    // Photos load after it is drawn and push the end down, so it is followed once more.
    const later = [setTimeout(() => toEnd(), 400), setTimeout(() => toEnd(), 1500)];
    return () => later.forEach(clearTimeout);
  }, [openId, toEnd]);

  // Something new: followed when reading at the end or when it is ours, else counted on the button.
  /** Every photo of the open conversation, oldest first, as the viewer pages through them. */
  const photos: ViewerPhoto[] = (thread?.messages ?? [])
    .filter((message) => message.imageId && (message.mediaKind ?? 'image') === 'image' && !message.deleted)
    .map((message) => ({
      src: `/api/inbox/images/${message.imageId}`,
      messageId: message.id,
      author:
        message.authorName ??
        (message.role === 'customer' ? (thread?.name ?? phoneOf(thread?.phone ?? null)) : t(`inbox.role.${message.role}`)),
      at: message.createdAt,
      caption: message.text || undefined,
    }));
  const lastId = thread?.messages.at(-1)?.id;
  const lastMine = thread?.messages.at(-1)?.role !== 'customer';
  const seenLast = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!lastId || seenLast.current === lastId) return;
    const first = seenLast.current === undefined;
    seenLast.current = lastId;
    if (first) return;
    if (atEnd.current || lastMine) {
      toEnd(true);
      const later = setTimeout(() => toEnd(), 500);
      return () => clearTimeout(later);
    }
    setBelow((count) => count + 1);
  }, [lastId, lastMine, toEnd]);
  useEffect(() => {
    seenLast.current = undefined;
    setBelow(0);
  }, [openId]);

  // The box grows with what is typed, up to a few lines, then scrolls.
  useEffect(() => {
    const field = box.current;
    if (!field) return;
    field.style.height = 'auto';
    field.style.height = `${Math.min(field.scrollHeight, 140)}px`;
  }, [draft]);

  const waitingCount = rows?.filter((row) => row.awaiting && row.status !== 'DONE').length ?? 0;
  useEffect(() => {
    const base = t('inbox.title');
    document.title = waitingCount > 0 ? `(${waitingCount}) ${base}` : base;
  }, [waitingCount, t]);

  const start = async () => {
    if (!fresh.phone.trim() || !fresh.text.trim() || starting) return;
    setStarting(true);
    try {
      const { id } = await api.post<{ id: string }>(base, {
        phone: fresh.phone,
        text: fresh.text,
      });
      setFresh({ open: false, phone: '', text: '' });
      openChat(id);
      void load();
    } catch (cause) {
      failure(cause);
    } finally {
      setStarting(false);
    }
  };

  /** A photo pasted into the box, as WhatsApp takes one. Words pasted are left as they are. */
  const pastePhoto = (event: { clipboardData: DataTransfer | null; preventDefault: () => void }) => {
    const pasted = [...(event.clipboardData?.files ?? [])].find((entry) => entry.type.startsWith('image/'));
    if (!pasted || !may.media) return;
    event.preventDefault();
    void choosePhoto(pasted);
  };

  const choosePhoto = async (picked: File | undefined) => {
    if (!picked) return;
    try {
      // Shrunk here, as every photo in the system is, before it is sent or kept.
      const data = await shrinkPhoto(picked);
      setFile(null);
      setPhoto({ data, preview: `data:image/jpeg;base64,${data}` });
    } catch {
      toast.error(t('errors.title'), t('errors.proofImageInvalid'));
    }
  };

  /** Only the company's number sends documents and mentions. */
  const ownNumber = !readOnly && base === '/api/inbox/mine';
  /** A photo, or a document where they are sent from here: chosen, or dropped on the conversation. */
  const chooseFile = async (picked: File | undefined) => {
    if (!picked) return;
    if (picked.type.startsWith('image/')) {
      await choosePhoto(picked);
      return;
    }
    if (!ownNumber || !sendable(picked.name)) {
      toast.error(t('errors.title'), t('errors.inboxFileKind'));
      return;
    }
    if (picked.size > MAX_FILE) {
      toast.error(t('errors.title'), t('errors.inboxFileTooBig'));
      return;
    }
    const chosenFor = openNow.current;
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(picked);
      });
      // Another conversation opened while it was read: not put in its box.
      if (openNow.current !== chosenFor) return;
      setPhoto(null);
      setFile({ name: picked.name, data, size: picked.size });
      requestAnimationFrame(() => box.current?.focus());
    } catch {
      toast.error(t('errors.title'), t('errors.inboxFileKind'));
    }
  };
  /** Something held over the conversation, to be dropped in it. */
  const [dropping, setDropping] = useState(false);

  /*
   * A group's people, to mention one: asked of WhatsApp when the group is
   * opened, and kept a few minutes.
   */
  const memberLists = useRef(new Map<string, { list: Members['members']; at: number }>());
  const [members, setMembers] = useState<Members['members']>([]);
  const groupOpen = ownNumber && thread?.group ? thread.id : null;
  useEffect(() => {
    const kept = groupOpen ? memberLists.current.get(groupOpen) : undefined;
    setMembers(kept?.list ?? []);
    if (!groupOpen || (kept && Date.now() - kept.at < 5 * 60_000)) return;
    let here = true;
    void api
      .get<Members>(`/api/inbox/mine/${encodeURIComponent(groupOpen)}/members`)
      .then((read) => {
        memberLists.current.set(groupOpen, { list: read.members, at: Date.now() });
        if (here) setMembers(read.members);
      })
      // The number is off, or WhatsApp is slow: the group is read and answered without its names.
      .catch(() => undefined);
    return () => {
      here = false;
    };
  }, [groupOpen]);
  const [mentionShut, setMentionShut] = useState(false);
  const [mentionIndex, setMentionIndex] = useState(0);
  const typedAt = groupOpen && !mentionShut ? typingMention(draft, Math.min(cursor, draft.length), mentions) : null;
  const typedName = typedAt?.query ?? null;
  const people = typedAt
    ? members.filter(
        (member) =>
          member.mention &&
          (!typedAt.query ||
            wordsMatch(member.mention.name, typedAt.query) ||
            (/^\d{3,}$/.test(typedAt.query) && searchable(member.phone).includes(typedAt.query.replace(/^0/, '')))),
      )
    : [];
  useEffect(() => {
    setMentionIndex(0);
  }, [typedName]);
  /** «@name» put in the box: over the @ being typed, or where the cursor is. */
  const mention = (person: Mention) => {
    const now = writing.current.draft;
    const at = typedAt ? typedAt.at : Math.min(box.current?.selectionStart ?? now.length, now.length);
    const end = typedAt ? Math.min(cursor, now.length) : at;
    // Another of the same name chosen before: told apart, so each name stands for one person.
    const taken = mentions.some((one) => one.name === person.name && one.jid !== person.jid);
    const name = taken ? `${person.name} ${person.jid.split('@')[0]!.slice(-4)}` : person.name;
    const gap = at > 0 && !/\s/.test(now[at - 1]!) ? ' ' : '';
    const put = `${gap}@${name} `;
    setDraft(now.slice(0, at) + put + now.slice(end).replace(/^ /, ''));
    setMentions((current) => [...current.filter((one) => one.jid !== person.jid), { jid: person.jid, name }]);
    setCursor(at + put.length);
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(at + put.length, at + put.length);
    });
  };
  /** The writer of a message, as mentioned. */
  const writerOf = (message: Message): Mention | null => {
    if (!groupOpen || !message.authorJid) return null;
    const known = members.find((member) => member.mention?.jid === message.authorJid)?.mention;
    const name = mentionName(message.authorName ?? '');
    return known ?? (name ? { jid: message.authorJid, name } : null);
  };

  const send = async () => {
    const text = draft.trim();
    if (!thread || (!text && !photo && !file) || sending) return;
    setSending(true);
    try {
      gone(
        await api.post<Thread>(`${base}/${thread.id}`, {
          text,
          ...(photo ? { image: photo.data } : {}),
          ...(file ? { file: { name: file.name, data: file.data } } : {}),
          ...(quote ? { quoteId: quote.id } : {}),
          ...(mentions.length ? { mentions: mentions.map(({ jid, name }) => ({ jid, name })) } : {}),
        }),
      );
      void load();
    } catch (cause) {
      failure(cause);
    } finally {
      setSending(false);
    }
  };

  const change = async (body: { messageId: string; text: string } | { messageId: string; delete: true }) => {
    if (!thread || changing) return;
    setChanging(true);
    try {
      setThread(await api.patch<Thread>(`${base}/${thread.id}`, body));
      setEditing(null);
      setDeleting(null);
      void load();
    } catch (cause) {
      failure(cause);
    } finally {
      setChanging(false);
    }
  };

  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (people.length > 0 && !event.nativeEvent.isComposing) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        setMentionIndex((index) => (index + (event.key === 'ArrowDown' ? 1 : people.length - 1)) % people.length);
        return;
      }
      if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') {
        event.preventDefault();
        mention(people[Math.min(mentionIndex, people.length - 1)]!.mention!);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setMentionShut(true);
        return;
      }
    }
    if (found && found.length > 0) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        setPickIndex((index) => (index + (event.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length);
        return;
      }
      if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') {
        event.preventDefault();
        pickReply(found[Math.min(pickIndex, found.length - 1)]!);
        return;
      }
    }
    if (found && event.key === 'Escape') {
      event.preventDefault();
      setDraft('');
      return;
    }
    // Enter sends; Shift+Enter starts a new line, as in WhatsApp on a computer.
    if (touch) return;
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
  };

  const header = (
    // On a phone an open conversation takes the whole screen, title and all.
    <div className={selected ? 'hidden md:block' : undefined}>
      <PageHeader
        title={t('inbox.title')}
        description={t('inbox.subtitle')}
        actions={
          // On a phone the number picker takes the row and the buttons shrink to icons.
          <div className="flex w-full items-center gap-2 sm:w-auto sm:flex-wrap [&>*:first-child]:min-w-0 [&>*:first-child]:flex-1 sm:[&>*:first-child]:flex-none">
            {tabs}
            {readOnly ? (
              <Badge tone="warning">
                <Eye className="me-1 inline size-3.5" />
                {t('inbox.watchReadOnly')}
              </Badge>
            ) : (
              <>
                {groupsApi && (
                  <Button
                    variant="secondary"
                    icon={<Users />}
                    aria-label={t('inbox.numberGroups')}
                    title={t('inbox.numberGroups')}
                    onClick={() => void openGroups()}
                    className="shrink-0"
                  >
                    <span className="hidden sm:inline">{t('inbox.numberGroups')}</span>
                  </Button>
                )}
                {groupsApi && canGroup && (
                  <Button
                    variant="secondary"
                    icon={<UserPlus />}
                    aria-label={t('inbox.groupMake.title')}
                    title={t('inbox.groupMake.title')}
                    onClick={() => setMakingGroup(true)}
                    className="shrink-0"
                  >
                    <span className="hidden sm:inline">{t('inbox.groupMake.title')}</span>
                  </Button>
                )}
                {silent && (
                  <Badge tone="warning">
                    <Eye className="me-1 inline size-3.5" />
                    {t('inbox.watchReadOnly')}
                  </Badge>
                )}
                {may.start && <Button
                  icon={<MessageSquarePlus />}
                  aria-label={t('inbox.newChat')}
                  title={t('inbox.newChat')}
                  onClick={() => setFresh((current) => ({ ...current, open: true }))}
                  className="shrink-0"
                >
                  <span className="hidden sm:inline">{t('inbox.newChat')}</span>
                </Button>}
              </>
            )}
          </div>
        }
      />
    </div>
  );

  if (!rows) {
    return (
      <div className="space-y-4">
        {header}
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const digits = query.replace(/\D/g, '');
  const words = query.trim();
  const mentionedGroups = rows.filter((row) => (row.mentioned ?? 0) > 0).length;
  const inView = rows.filter(
    (row) =>
      (listView === 'groups' ? Boolean(row.group) : !row.group) &&
      (listView !== 'waiting' || (row.awaiting && row.status !== 'DONE')) &&
      (!lateOnly || isLate(row)) &&
      (!digits || searchable(row.phone).includes(digits)) &&
      (digits || !words || wordsMatch(`${row.name ?? ''} ${row.lastText}`, words)) &&
      (!labelFilter || (org.marks[row.id]?.labels ?? []).includes(labelFilter)),
  );
  // Archived: out of the list, one row away — unless what is looked for is there.
  const archivedRows = inView.filter((row) => org.marks[row.id]?.archived);
  // Done: out of the list like the archived, until the customer writes again.
  const doneRows = inView.filter((row) => row.status === 'DONE' && !org.marks[row.id]?.archived);
  const searching = Boolean(digits || words);
  const shown = (
    showArchived
      ? archivedRows
      : showDone
        ? doneRows
        : searching
          ? inView
          : inView.filter((row) => !org.marks[row.id]?.archived && row.status !== 'DONE')
  )
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      // Waiting: whoever has waited longest first.
      if (listView === 'waiting') {
        const wa = a.row.waitingSince ? new Date(a.row.waitingSince).getTime() : Infinity;
        const wb = b.row.waitingSince ? new Date(b.row.waitingSince).getTime() : Infinity;
        if (wa !== wb) return wa - wb;
      }
      const pa = org.marks[a.row.id]?.pinned ? new Date(org.marks[a.row.id]!.pinnedAt ?? 0).getTime() : -1;
      const pb = org.marks[b.row.id]?.pinned ? new Date(org.marks[b.row.id]!.pinnedAt ?? 0).getTime() : -1;
      if ((pa >= 0) !== (pb >= 0)) return pa >= 0 ? -1 : 1;
      return a.index - b.index;
    })
    .map((entry) => entry.row);
  const archivedUnread = archivedRows.filter((row) => row.unread > 0 || org.marks[row.id]?.markedUnread).length;

  /*
   * Three columns when a remittance or a customer's file is open: the list, the
   * conversation and the panel side by side from a laptop's width. Where the
   * three do not fit, the list steps aside by itself while the panel is open.
   */
  const sidePanel = Boolean(activeNotice || (profileOpen && thread));
  const folded = listFolded || autoFolded;
  const columns = folded
    ? `md:grid-cols-[minmax(0,1fr)] ${sidePanel ? 'xl:grid-cols-[minmax(0,1fr)_26rem]' : ''}`
    : `md:grid-cols-[20rem_minmax(0,1fr)] lg:grid-cols-[21rem_minmax(0,1fr)] ${
        sidePanel ? 'xl:grid-cols-[19rem_minmax(0,1fr)_24rem] 2xl:grid-cols-[21rem_minmax(0,1fr)_26rem]' : ''
      }`;

  return (
    <div className="space-y-4">
      {header}
      <div className={`grid gap-4 transition-[grid-template-columns] duration-300 ${columns}`}>
        {/* The list: the whole page on a phone, a column beside the conversation from a tablet. */}
        <Card
          className={`${selected ? 'hidden' : 'flex'} flex-col overflow-hidden ${folded ? 'md:hidden' : 'md:flex'} md:h-[calc(100dvh-13.5rem)] md:min-h-[24rem]`}
        >
          {listTop}
          {monitor && (() => {
            const open = rows.filter((row) => !row.group && !org.marks[row.id]?.archived);
            const late = open.filter(isLate).length;
            const pick = (on: boolean, only: boolean) => {
              setListView(on ? 'people' : 'waiting');
              setLateOnly(!on && only);
              // The whole of them: not only those of a label or of what was typed.
              setQuery('');
              setLabelFilter(null);
              setShowArchived(false);
              setShowDone(false);
            };
            const waitingOn = listView === 'waiting' && !lateOnly;
            return (
              <div className="grid shrink-0 grid-cols-2 gap-2 border-b border-border-subtle p-3">
                <button
                  type="button"
                  aria-pressed={waitingOn}
                  onClick={() => pick(waitingOn, false)}
                  className={`rounded-xl px-3 py-2 text-start ring-1 transition-colors ${
                    waitingOn ? 'bg-primary-subtle ring-primary' : 'bg-surface ring-border-subtle hover:bg-surface-sunken'
                  }`}
                >
                  <span className="block text-xl font-bold leading-tight tabular-nums text-content">
                    {open.filter((row) => row.awaiting && row.status !== 'DONE').length}
                  </span>
                  <span className="block text-xs text-content-secondary">{t('inbox.monitor.waiting')}</span>
                </button>
                <button
                  type="button"
                  aria-pressed={lateOnly}
                  onClick={() => pick(lateOnly, true)}
                  className={`rounded-xl px-3 py-2 text-start ring-1 transition-colors ${
                    lateOnly ? 'bg-danger-subtle ring-danger' : 'bg-surface ring-border-subtle hover:bg-surface-sunken'
                  }`}
                >
                  <span className={`block text-xl font-bold leading-tight tabular-nums ${late ? 'text-danger-text' : 'text-content'}`}>
                    {late}
                  </span>
                  <span className="block text-xs text-content-secondary">{t('inbox.monitor.late', { minutes: waitAlert })}</span>
                </button>
              </div>
            );
          })()}
          <div className="shrink-0 space-y-2 border-b border-border-subtle p-3">
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <Input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t('inbox.search')}
                  iconStart={<Search className="size-4" />}
                />
              </div>
              <button
                type="button"
                onClick={() => foldList(true)}
                aria-label={t('inbox.foldList')}
                title={t('inbox.foldList')}
                className="hidden size-10 shrink-0 place-items-center rounded-xl text-content-tertiary ring-1 ring-border-subtle transition hover:bg-surface-sunken hover:text-content md:grid"
              >
                <ChevronsRight className="size-4 rtl:rotate-0 ltr:rotate-180" />
              </button>
            </div>
            <div className="flex gap-1 overflow-x-auto rounded-xl bg-surface-sunken p-1 text-sm [scrollbar-width:none]">
              {(['people', 'waiting', ...(may.groups ? (['groups'] as const) : []), ...(withNotices ? (['notices'] as const) : [])] as const).map((view) => (
                <button
                  key={view}
                  type="button"
                  aria-pressed={listView === view}
                  onClick={() => {
                    setListView(view);
                    setLateOnly(false);
                  }}
                  className={`min-h-9 flex-1 shrink-0 whitespace-nowrap rounded-lg px-2 py-1.5 font-medium ${
                    listView === view
                      ? 'bg-surface text-content shadow-sm'
                      : 'text-content-secondary'
                  }`}
                >
                  {view === 'waiting'
                    ? t('inbox.waiting', { count: waitingCount })
                    : view === 'groups'
                      ? `${t('inbox.groups')}${mentionedGroups ? ` (@${mentionedGroups})` : ''}`
                      : view === 'notices'
                        ? `${t('inbox.notice.tab')}${checkingCount ? ` (${checkingCount})` : ''}`
                        : t('inbox.people')}
                </button>
              ))}
            </div>
          </div>
          {/* On a phone the page itself scrolls: a scroll box as tall as its list would hold the finger and move nothing. */}
          <div className="min-h-0 flex-1 md:overflow-y-auto md:overscroll-contain">
            {listView === 'notices' ? (
              noticeRows.length === 0 ? (
                <p className="px-4 py-10 text-center text-sm text-content-tertiary">{t('inbox.notice.none')}</p>
              ) : (
                noticeRows.map((row) => {
                  const late = row.status === 'CHECKING' ? checkingLate(row.sentAt, noticeNow) : 'ok';
                  return (
                    <button
                      key={row.id}
                      type="button"
                      aria-pressed={activeNotice === row.id}
                      onPointerEnter={() => readAhead(row.chatId)}
                      onTouchStart={() => readAhead(row.chatId)}
                      onClick={() => {
                        openChat(row.chatId);
                        setActiveNotice(row.id);
                      }}
                      className={`flex w-full items-center gap-3 border-b border-s-4 border-border-subtle px-3 py-2.5 text-start last:border-b-0 ${
                        late === 'veryLate' ? 'border-s-danger' : late === 'late' ? 'border-s-warning' : 'border-s-transparent'
                      } ${activeNotice === row.id ? 'bg-primary-subtle' : 'hover:bg-surface-sunken'}`}
                    >
                      {row.imageId ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={`/api/inbox/images/${row.imageId}`}
                          alt=""
                          loading="lazy"
                          className="size-11 shrink-0 rounded-lg bg-surface-sunken object-cover ring-1 ring-border-subtle"
                        />
                      ) : (
                        <span className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg bg-surface-sunken text-lg ring-1 ring-border-subtle">
                          {row.direction === 'OUT' ? '📤' : '📥'}
                        </span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <span className="truncate text-sm font-semibold text-content">
                            {row.customerName ?? phoneOf(row.customerPhone) ?? '—'}
                          </span>
                          <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${STATUS_STYLE[row.status]}`}>
                            {t(`inbox.notice.status.${row.status}`)}
                          </span>
                        </span>
                        <span className="mt-0.5 flex items-center justify-between gap-2 text-xs text-content-secondary">
                          <span className="truncate">
                            <span
                              className={`me-1 rounded px-1 text-[10px] font-bold ${
                                row.direction === 'OUT' ? 'bg-primary-subtle text-primary-text' : 'bg-success-subtle text-success-text'
                              }`}
                            >
                              {t(row.direction === 'OUT' ? 'inbox.out.short' : 'inbox.out.inShort')}
                            </span>
                            {networkLabel(t, row.network)}
                            {row.direction === 'OUT'
                              ? row.deliverAmount && ` · ${Number(row.deliverAmount) / 1e8} ${row.deliverCurrency ?? ''}`
                              : row.amount && ` · ${Number(row.amount) / 1e8} ${row.currency ?? ''}`}
                          </span>
                          {(row.replyCount ?? 0) > 0 && (
                            <span className="shrink-0 rounded-full bg-primary px-1.5 text-[10px] font-bold text-white">
                              {row.replyCount}
                            </span>
                          )}
                        </span>
                        {row.agentName && (
                          <span className="block truncate text-[11px] text-content-tertiary">{row.agentName}</span>
                        )}
                      </span>
                    </button>
                  );
                })
              )
            ) : (
              <>
              {scope && (org.labels.length > 0 || showArchived) && (
                <div className="flex items-center gap-1.5 overflow-x-auto border-b border-border-subtle px-3 py-2 [scrollbar-width:none]">
                  {org.labels.map((label) => (
                    <button
                      key={label.id}
                      type="button"
                      aria-pressed={labelFilter === label.id}
                      onClick={() => setLabelFilter((current) => (current === label.id ? null : label.id))}
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 transition-colors ${
                        labelFilter === label.id ? 'text-white ring-transparent' : 'bg-surface text-content-secondary ring-border-subtle'
                      }`}
                      style={labelFilter === label.id ? { background: label.color } : undefined}
                    >
                      <Tag className="size-3" style={labelFilter === label.id ? undefined : { color: label.color }} />
                      {label.name}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setLabelsOpen(true)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-xs font-semibold text-primary-text hover:bg-surface-sunken"
                  >
                    <Tag className="size-3" />
                    {t('inbox.labels.title')}
                  </button>
                </div>
              )}
              {scope && showArchived ? (
                <button
                  type="button"
                  onClick={() => setShowArchived(false)}
                  className="flex w-full items-center gap-3 border-b border-border-subtle px-4 py-3 text-start text-sm font-semibold text-content hover:bg-surface-sunken/60"
                >
                  <ArrowLeft className="size-4 rtl:-scale-x-100" />
                  {t('inbox.archived')}
                </button>
              ) : (
                scope &&
                !searching &&
                archivedRows.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowArchived(true)}
                    className="flex w-full items-center gap-3 px-4 py-2.5 text-start hover:bg-surface-sunken/60"
                  >
                    <span className="inline-flex size-11 shrink-0 items-center justify-center">
                      <Archive className="size-5 wa-accent-text" />
                    </span>
                    <span className="flex-1 text-[15px] font-semibold text-content">{t('inbox.archived')}</span>
                    <span className={`text-xs font-semibold tabular-nums ${archivedUnread ? 'wa-accent-text' : 'text-content-tertiary'}`}>
                      {archivedUnread || archivedRows.length}
                    </span>
                  </button>
                )
              )}
              {canStatus && !showArchived && showDone ? (
                <button
                  type="button"
                  onClick={() => setShowDone(false)}
                  className="flex w-full items-center gap-3 border-b border-border-subtle px-4 py-3 text-start text-sm font-semibold text-content hover:bg-surface-sunken/60"
                >
                  <ArrowLeft className="size-4 rtl:-scale-x-100" />
                  {t('inbox.status.doneList')}
                </button>
              ) : (
                canStatus &&
                !showArchived &&
                !searching &&
                doneRows.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowDone(true)}
                    className="flex w-full items-center gap-3 px-4 py-2.5 text-start hover:bg-surface-sunken/60"
                  >
                    <span className="inline-flex size-11 shrink-0 items-center justify-center">
                      <CheckCircle2 className="size-5 text-success-text" />
                    </span>
                    <span className="flex-1 text-[15px] font-semibold text-content">{t('inbox.status.doneList')}</span>
                    <span className="text-xs font-semibold tabular-nums text-content-tertiary">{doneRows.length}</span>
                  </button>
                )
              )}
              {shown.length === 0 ? (
              // Found only in the messages: those are shown below, not "nothing".
              searching && messageHits?.length ? null : (
              <p className="px-4 py-10 text-center text-sm text-content-tertiary">
                {t('inbox.empty')}
              </p>
              )
            ) : (
              shown.map((row) => (
                <div key={row.id} className="group/row relative">
                <button
                  type="button"
                  aria-pressed={selected === row.id}
                  onPointerEnter={() => readAhead(row.id)}
                  onTouchStart={() => readAhead(row.id)}
                  onFocus={() => readAhead(row.id)}
                  onClick={() => {
                    openChat(row.id);
                    if (markOf(row.id)?.markedUnread) void markChat(row.id, { markedUnread: false });
                  }}
                  className={`flex w-full items-center gap-3 px-3 py-2.5 text-start transition-colors ${
                    selected === row.id ? 'bg-surface-sunken' : 'hover:bg-surface-sunken/60'
                  }`}
                >
                  <Avatar name={row.name} phone={row.phone} group={row.group} />
                  <span className="min-w-0 flex-1 border-b border-border-subtle pb-2.5">
                  <span className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5 truncate text-[15px] font-semibold text-content">
                      {row.name ?? (
                        <span className="ltr-content tabular-nums">
                          {phoneOf(row.phone) ?? t('inbox.phoneHidden')}
                        </span>
                      )}
                    </span>
                    <span
                      className={`shrink-0 text-[11px] tabular-nums ${
                        row.unread > 0 || markOf(row.id)?.markedUnread ? 'font-semibold wa-accent-text' : 'text-content-tertiary'
                      } ${scope ? 'transition-opacity group-hover/row:opacity-0' : ''}`}
                      title={when(row.lastMessageAt)}
                    >
                      {listTime(row.lastMessageAt, t('inbox.yesterday'))}
                    </span>
                  </span>
                  <span className="mt-0.5 flex items-center justify-between gap-2">
                    <span
                      className={`flex min-w-0 items-center gap-1 truncate text-[13px] ${
                        row.unread > 0 ? 'font-semibold text-content' : 'text-content-secondary'
                      }`}
                    >
                      {unsent[row.id] && selected !== row.id ? (
                        <span className="truncate">
                          <span className="font-semibold text-danger-text">{t('inbox.draft')}</span> {unsent[row.id]}
                        </span>
                      ) : (
                        <>
                          {row.lastFromMe && <Ticks ack={row.lastAck ?? null} className="shrink-0 wa-meta" />}
                          <span className="truncate">
                            {row.lastAuthor && <bdi className="font-semibold">{row.lastAuthor}: </bdi>}
                            {row.lastText}
                          </span>
                        </>
                      )}
                    </span>
                    {busy.get(row.phone ?? '') ? (
                      <span
                        className="inline-flex max-w-[9rem] shrink-0 items-center gap-1 truncate rounded-full bg-warning-subtle px-2 py-0.5 text-[11px] font-semibold text-warning-text"
                        title={t('inbox.busyWith', { name: busy.get(row.phone ?? '')!.name })}
                      >
                        <Headset className="size-3 shrink-0" />
                        <span className="truncate">
                          {busy.get(row.phone ?? '')!.typing
                            ? t('inbox.busyTyping', { name: busy.get(row.phone ?? '')!.name })
                            : busy.get(row.phone ?? '')!.name}
                        </span>
                      </span>
                    ) : (
                      <span className="flex shrink-0 items-center gap-1">
                        {(() => {
                          // Answered or put aside by the teller: no wait to count.
                          if (!row.awaiting || row.group || (row.status && row.status !== 'OPEN')) {
                            return row.status === 'PENDING' ? (
                              <span className="rounded-full bg-primary-subtle px-1.5 py-px text-[10px] font-semibold text-primary-text">
                                {t('inbox.status.PENDING')}
                              </span>
                            ) : null;
                          }
                          if (!row.waitingSince) {
                            return (
                              <span className="rounded-full bg-warning-subtle px-1.5 py-px text-[10px] font-semibold text-warning-text">
                                {t('inbox.awaiting')}
                              </span>
                            );
                          }
                          const waited = waitedFor(row.waitingSince, tick, t);
                          const late = waited.minutes >= waitAlert;
                          return (
                            <span
                              title={t('inbox.wait.title', { time: waited.short })}
                              className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-px text-[10px] font-bold tabular-nums ${
                                late ? 'bg-danger-subtle text-danger-text' : 'bg-warning-subtle text-warning-text'
                              }`}
                            >
                              <Clock className="size-3" />
                              {waited.short}
                            </span>
                          );
                        })()}
                        {row.hidden && (
                          <span role="img" title={hiddenWords(row)} aria-label={hiddenWords(row)}>
                            <EyeOff className="size-3.5 text-content-tertiary" />
                          </span>
                        )}
                        {markOf(row.id)?.pinned && (
                          <Pin className="size-3.5 rotate-45 text-content-tertiary" aria-label={t('inbox.menu.pin')} />
                        )}
                        {(row.mentioned ?? 0) > 0 && (
                          <span
                            role="img"
                            title={t('inbox.mention.us')}
                            aria-label={t('inbox.mention.us')}
                            className="inline-flex size-5 items-center justify-center rounded-full text-white wa-accent-bg"
                          >
                            <AtSign className="size-3" />
                          </span>
                        )}
                        {(row.unread > 0 || markOf(row.id)?.markedUnread) && (
                          <span className="inline-flex min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-bold leading-5 text-white tabular-nums wa-accent-bg">
                            {row.unread > 99 ? '99+' : row.unread > 0 ? row.unread : ''}
                          </span>
                        )}
                      </span>
                    )}
                  </span>
                  {(markOf(row.id)?.labels.length ?? 0) > 0 && (
                    <span className="mt-1 flex flex-wrap gap-1">
                      {org.labels
                        .filter((label) => markOf(row.id)!.labels.includes(label.id))
                        .map((label) => (
                          <span
                            key={label.id}
                            className="inline-flex items-center gap-1 rounded-full px-1.5 py-px text-[10px] font-semibold text-white"
                            style={{ background: label.color }}
                          >
                            {label.name}
                          </span>
                        ))}
                    </span>
                  )}
                  </span>
                </button>
                {scope && (
                  <button
                    type="button"
                    aria-label={t('inbox.menu.open')}
                    title={t('inbox.menu.open')}
                    onClick={(event) => {
                      const box = event.currentTarget.getBoundingClientRect();
                      setMenuFor((current) =>
                        current?.id === row.id
                          ? null
                          : { id: row.id, at: { top: box.top, bottom: box.bottom, left: box.left, right: box.right } },
                      );
                    }}
                    className={`absolute end-2 top-2 inline-flex size-8 items-center justify-center rounded-full bg-surface text-content-secondary shadow-sm ring-1 ring-border-subtle transition-opacity hover:text-content ${
                      touch || menuFor?.id === row.id ? '' : 'opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100'
                    }`}
                  >
                    <MoreVertical className="size-4" />
                  </button>
                )}
                {menuFor?.id === row.id && (
                  <ChatMenu
                    at={menuFor.at}
                    mark={markOf(row.id)}
                    labels={org.labels}
                    onChange={(change) => void markChat(row.id, change)}
                    {...(canStatus && !row.group ? { status: row.status ?? 'OPEN', onStatus: (status: ChatStatus) => void setStatus(row.id, status) } : {})}
                    {...(canHide ? {
                          hidden: Boolean(row.hidden),
                          onHide: () => {
                            setMenuFor(null);
                            setHideFor(row.id);
                          },
                          onShow: () => void setHidden(row.id, false),
                        } : {})}
                    onNewLabel={() => {
                      setMenuFor(null);
                      setLabelsOpen(true);
                    }}
                    onClose={() => setMenuFor(null)}
                  />
                )}
                </div>
              ))
            )}
              {searching && messageHits && messageHits.length > 0 && !showArchived && !showDone && (
                <div>
                  <p className="sticky top-0 z-10 border-y border-border-subtle bg-surface-sunken px-4 py-1.5 text-xs font-semibold text-content-secondary">
                    {t('inbox.inMessages', { count: messageHits.length })}
                  </p>
                  {messageHits
                    .filter((hit) => (listView === 'groups' ? hit.group : !hit.group))
                    .map((hit) => (
                      <button
                        key={hit.messageId}
                        type="button"
                        onPointerEnter={() => readAhead(hit.chatId)}
                        onClick={() => {
                          pendingJump.current = { chatId: hit.chatId, messageId: hit.messageId };
                          openChat(hit.chatId);
                        }}
                        className={`flex w-full items-start gap-3 border-b border-border-subtle px-3 py-2.5 text-start ${
                          selected === hit.chatId ? 'bg-surface-sunken' : 'hover:bg-surface-sunken/60'
                        }`}
                      >
                        <Avatar name={hit.name} phone={hit.phone} group={hit.group} size="sm" />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center justify-between gap-2">
                            <span className="truncate text-sm font-semibold text-content">
                              {hit.name ?? <span className="ltr-content tabular-nums">{phoneOf(hit.phone) ?? t('inbox.phoneHidden')}</span>}
                            </span>
                            <span className="shrink-0 text-[11px] tabular-nums text-content-tertiary" title={when(hit.createdAt)}>
                              {listTime(hit.createdAt, t('inbox.yesterday'))}
                            </span>
                          </span>
                          <span className="mt-0.5 line-clamp-2 text-[13px] text-content-secondary">
                            {hit.fromMe && <span className="font-semibold text-content-tertiary">{t('inbox.you')}: </span>}
                            <Highlight text={hit.text} term={words} />
                          </span>
                        </span>
                      </button>
                    ))}
                </div>
              )}
              </>
            )}
          </div>
        </Card>

        {/* The conversation: under the top bar on a phone, beside the list from a tablet. */}
        <Card
          className={`${selected ? 'flex' : 'hidden md:flex'} relative h-[calc(100dvh-7.75rem)] min-h-[24rem] flex-col overflow-hidden md:h-[calc(100dvh-13.5rem)]`}
        >
          {folded && (
            <button
              type="button"
              onClick={() => foldList(false)}
              aria-label={t('inbox.unfoldList')}
              title={t('inbox.unfoldList')}
              className="absolute start-0 top-1/2 z-20 hidden h-14 w-5 -translate-y-1/2 place-items-center rounded-e-xl bg-primary text-white shadow-md transition hover:w-6 md:grid"
            >
              <ChevronsLeft className="size-3.5 rtl:rotate-0 ltr:rotate-180" />
            </button>
          )}
          {!selected ? (
            <div className="flex flex-1 items-center justify-center p-6">
              <EmptyState title={t('inbox.choose')} />
            </div>
          ) : !thread ? (
            <div className="p-4">
              <Skeleton className="h-64 w-full" />
            </div>
          ) : (
            <>
              <div className="flex shrink-0 items-center gap-2.5 border-b border-border-subtle bg-surface px-2 py-2 sm:px-4">
                <button
                  type="button"
                  aria-label={t('inbox.back')}
                  onClick={closeChat}
                  className="inline-flex size-10 shrink-0 items-center justify-center rounded-full text-content-secondary hover:bg-surface-sunken md:hidden"
                >
                  <ArrowLeft className="size-5 rtl:-scale-x-100" />
                </button>
                <button
                  type="button"
                  disabled={!scope || (!thread.group && !may.profile)}
                  onClick={() => {
                    setActiveNoticeRaw(null);
                    setProfileOpen((open) => !open);
                  }}
                  title={scope && (thread.group || may.profile) ? t(thread.group ? 'inbox.groupMake.about' : 'inbox.profile.title') : undefined}
                  className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl py-0.5 text-start enabled:hover:bg-surface-sunken/70"
                >
                <Avatar name={thread.name} phone={thread.phone} group={thread.group} size="sm" />
                <div className="min-w-0 flex-1 text-start">
                  <p className="truncate text-sm font-semibold text-content">
                    {thread.name ?? (
                      <span className="ltr-content tabular-nums">
                        {phoneOf(thread.phone) ?? t('inbox.phoneHidden')}
                      </span>
                    )}
                  </p>
                  {thread.group && members.length > 0 && (
                    <p className="truncate text-xs text-content-tertiary">
                      {members
                        .map((member) => (member.me ? t('inbox.you') : (member.mention?.name ?? '')))
                        .filter(Boolean)
                        .join(locale === 'ar' ? '، ' : ', ')}
                    </p>
                  )}
                  {thread.name && thread.phone && !isVeiled(thread.phone) && (
                    <p className="text-xs text-content-tertiary">
                      <span className="ltr-content inline-block tabular-nums">
                        {phoneOf(thread.phone)}
                      </span>
                    </p>
                  )}
                </div>
                </button>
                {rows.find((row) => row.id === thread.id)?.hidden && (
                  <span
                    role="img"
                    title={hiddenWords(rows.find((row) => row.id === thread.id)!)}
                    aria-label={hiddenWords(rows.find((row) => row.id === thread.id)!)}
                    className="hidden size-8 shrink-0 items-center justify-center rounded-full bg-surface-sunken text-content-secondary sm:inline-flex"
                  >
                    <EyeOff className="size-4" />
                  </span>
                )}
                {withNotices && !thread.group && (
                  <button
                    type="button"
                    title={t('inbox.out.open')}
                    onClick={() => void openOutgoing(thread.id)}
                    className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-primary-subtle px-2.5 text-xs font-bold text-primary-text hover:bg-primary/15"
                  >
                    <SendHorizontal className="size-4 rtl:-scale-x-100" />
                    <span className="hidden sm:inline">{t('inbox.out.open')}</span>
                  </button>
                )}
                {canStatus && !thread.group && (() => {
                  const status = rows.find((row) => row.id === thread.id)?.status ?? 'OPEN';
                  return status === 'DONE' ? (
                    <button
                      type="button"
                      title={t('inbox.status.reopen')}
                      onClick={() => void setStatus(thread.id, 'OPEN')}
                      className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-success-subtle px-2.5 text-xs font-bold text-success-text hover:opacity-90"
                    >
                      <RotateCcw className="size-4" />
                      <span className="hidden sm:inline">{t('inbox.status.reopen')}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      title={t('inbox.status.finish')}
                      onClick={() => void setStatus(thread.id, 'DONE')}
                      className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-xs font-bold text-content-secondary ring-1 ring-border-subtle hover:bg-surface-sunken hover:text-content"
                    >
                      <CheckCircle2 className="size-4" />
                      <span className="hidden sm:inline">{t('inbox.status.finish')}</span>
                    </button>
                  );
                })()}
                <button
                  type="button"
                  aria-label={t('inbox.searchChat')}
                  title={t('inbox.searchChat')}
                  onClick={() => {
                    setSearchOpen((open) => !open);
                    setTerm('');
                  }}
                  className={`inline-flex size-10 shrink-0 items-center justify-center rounded-full hover:bg-surface-sunken ${
                    searchOpen ? 'bg-surface-sunken text-content' : 'text-content-secondary'
                  }`}
                >
                  <Search className="size-5" />
                </button>
                {thread.group && customerLinks && (
                  <GroupCustomerChip chatId={thread.id} groupName={thread.name ?? ''} canLink={customerLinks.link} />
                )}
                {thread.phone && !isVeiled(thread.phone) && (
                  <a
                    href={`https://wa.me/${thread.phone}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={t('inbox.openWhatsapp')}
                    className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium text-primary-text hover:bg-surface-sunken"
                  >
                    <ExternalLink className="size-4" />
                    <span className="hidden sm:inline">{t('inbox.openWhatsapp')}</span>
                  </a>
                )}
              </div>

              {searchOpen && (
                <div className="flex shrink-0 items-center gap-1.5 border-b border-border-subtle bg-surface px-2 py-1.5">
                  <Input
                    autoFocus
                    value={term}
                    onChange={(event) => setTerm(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && hits.length) setHit((index) => (index + 1) % hits.length);
                      if (event.key === 'Escape') setSearchOpen(false);
                    }}
                    placeholder={t('inbox.searchChatPlaceholder')}
                    iconStart={<Search className="size-4" />}
                    className="h-9"
                  />
                  <span className="shrink-0 px-1 text-xs tabular-nums text-content-tertiary">
                    {needle ? `${hits.length ? hits.length - Math.min(hit, hits.length - 1) : 0}/${hits.length}` : ''}
                  </span>
                  <button
                    type="button"
                    aria-label={t('inbox.searchOlder')}
                    disabled={hits.length < 2}
                    onClick={() => setHit((index) => (index + 1) % hits.length)}
                    className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-content-secondary hover:bg-surface-sunken disabled:opacity-40"
                  >
                    <ChevronUp className="size-5" />
                  </button>
                  <button
                    type="button"
                    aria-label={t('inbox.searchNewer')}
                    disabled={hits.length < 2}
                    onClick={() => setHit((index) => (index - 1 + hits.length) % hits.length)}
                    className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-content-secondary hover:bg-surface-sunken disabled:opacity-40"
                  >
                    <ChevronDown className="size-5" />
                  </button>
                  <button
                    type="button"
                    aria-label={t('common.close')}
                    onClick={() => setSearchOpen(false)}
                    className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-content-secondary hover:bg-surface-sunken"
                  >
                    <X className="size-4" />
                  </button>
                </div>
              )}
              {busy.get(thread.phone ?? '') && (
                <p className="flex shrink-0 items-center gap-2 border-b border-warning/30 bg-warning-subtle px-3 py-2 text-xs font-semibold text-warning-text">
                  <Headset className="size-4 shrink-0" />
                  {busy.get(thread.phone ?? '')!.typing
                    ? t('inbox.busyTypingLong', { name: busy.get(thread.phone ?? '')!.name })
                    : t('inbox.busyWith', { name: busy.get(thread.phone ?? '')!.name })}
                </p>
              )}
              <div
                className="relative flex min-h-0 flex-1 flex-col"
                onDragOver={(event) => {
                  if (silent || !may.media || !event.dataTransfer.types.includes('Files')) return;
                  event.preventDefault();
                  setDropping(true);
                }}
                onDragLeave={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false);
                }}
                onDrop={(event) => {
                  if (silent || !may.media || !event.dataTransfer.types.includes('Files')) return;
                  event.preventDefault();
                  setDropping(false);
                  void chooseFile(event.dataTransfer.files[0]);
                }}
              >
              {dropping && (
                <div className="pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded-2xl border-2 border-dashed border-[var(--wa-accent)] bg-surface/85 text-sm font-semibold text-content">
                  {t(ownNumber ? 'inbox.dropHere' : 'inbox.dropPhoto')}
                </div>
              )}
              <div
                ref={scroller}
                onScroll={onScroll}
                className="wa-wall flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-3 pb-3 pt-1 sm:px-[5%]"
              >
                {thread.messages.map((message, index) => {
                  const before = thread.messages[index - 1];
                  const mine = message.role !== 'customer';
                  const newDay = !before || dayKeyOf(before.createdAt) !== dayKeyOf(message.createdAt);
                  // A run: one side, one writer, one day — only its first has the tail and the name.
                  const firstOfRun =
                    newDay ||
                    !before ||
                    before.role !== message.role ||
                    (before.authorName ?? '') !== (message.authorName ?? '');
                  const quoted =
                    message.quotedId !== undefined && message.quotedId !== null
                      ? (thread.messages.find((other) => other.id === message.quotedId) ?? null)
                      : undefined;
                  const writer = message.authorName ?? (message.role === 'bot' ? t('inbox.role.bot') : null);
                  const photoOnly =
                    Boolean(message.imageId) &&
                    ((message.mediaKind ?? 'image') === 'image' || message.mediaKind === 'sticker') &&
                    !message.text &&
                    !message.deleted;
                  // A sticker alone has no bubble, as on WhatsApp.
                  const stickerOnly = photoOnly && message.mediaKind === 'sticker' && !message.quotedId;
                  return (
                    <Fragment key={message.id}>
                      {newDay && (
                        <div className="sticky top-1 z-10 my-2 self-center rounded-lg px-3 py-1 text-xs font-medium wa-chip">
                          {dayChip(message.createdAt, locale, { today: t('inbox.today'), yesterday: t('inbox.yesterday') })}
                        </div>
                      )}
                      {newFrom?.chat === thread.id && newFrom.id === message.id && (
                        <div role="separator" className="my-2 flex items-center gap-3 text-xs font-semibold wa-accent-text">
                          <span className="h-px flex-1 bg-[var(--wa-accent)] opacity-40" />
                          {t('inbox.newMessages')}
                          <span className="h-px flex-1 bg-[var(--wa-accent)] opacity-40" />
                        </div>
                      )}
                      <div
                        id={`m-${message.id}`}
                        className={`group relative flex items-start gap-1 ${mine ? 'flex-row-reverse' : ''} ${firstOfRun ? 'mt-2' : 'mt-0.5'} ${
                          message.reactions?.length ? 'mb-3.5' : ''
                        }`}
                      >
                        <div
                          onClick={touch ? () => setTapped((current) => (current === message.id ? null : message.id)) : undefined}
                          className={`${stickerOnly ? 'relative max-w-[85%]' : 'wa-bubble max-w-[85%] rounded-lg px-2 pb-1 pt-1 text-[14.5px] leading-snug sm:max-w-[65%]'} ${
                            stickerOnly ? '' : mine ? 'wa-out' : 'wa-in'
                          } ${firstOfRun && !stickerOnly ? (mine ? 'wa-tail-out rounded-se-none' : 'wa-tail-in rounded-ss-none') : ''} ${
                            shownHit?.id === message.id ? 'ring-2 ring-yellow-400' : ''
                          } ${flash === message.id ? 'wa-flash' : ''}`}
                        >
                          {firstOfRun && writer && (thread.group || mine) && (
                            <p className="mb-0.5 text-[12.5px] font-semibold" style={{ color: colourOf(writer) }}>
                              {!mine && !silent && writerOf(message) ? (
                                <button
                                  type="button"
                                  title={t('inbox.mention.one', { name: writerOf(message)!.name })}
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    mention(writerOf(message)!);
                                  }}
                                  className="hover:underline"
                                >
                                  {writer}
                                </button>
                              ) : (
                                writer
                              )}
                            </p>
                          )}
                          {quoted !== undefined && <QuoteLine message={quoted} onJump={() => jumpTo(message.quotedId!)} />}
                          {message.imageId && (
                            <MediaView
                              message={message}
                              onOpen={setViewing}
                              meta={
                                photoOnly ? (
                                  <span className="inline-flex items-center gap-1 leading-none">
                                    {message.edited && <span>{t('inbox.edited')}</span>}
                                    <span className="tabular-nums" title={when(message.createdAt)}>
                                      {clockOf(message.createdAt)}
                                    </span>
                                    {mine && <Ticks ack={message.ack} />}
                                  </span>
                                ) : undefined
                              }
                            />
                          )}
                          {withNotices && message.imageId && message.role === 'customer' && !message.deleted && message.mediaKind !== 'sticker' && (
                            <button
                              type="button"
                              onClick={() => void takeNotice(message.id)}
                              className="mb-1 inline-flex items-center gap-1 rounded-full bg-primary-subtle px-2.5 py-1 text-[11px] font-bold text-primary-text hover:bg-primary/15"
                            >
                              <BadgeDollarSign className="size-3.5" />
                              {t('inbox.notice.take')}
                            </button>
                          )}
                          {message.deleted ? (
                            <span className="italic wa-meta">🚫 {t('inbox.deleted')}</span>
                          ) : (
                            message.text && <MessageWords text={message.text} term={needle ? term.trim() : ''} mentions={message.mentions} />
                          )}
                          {/* Time and ticks sit at the end of the last line, as WhatsApp sets them. */}
                          {!photoOnly && (
                          <span className="float-end ms-3 mt-1.5 inline-flex translate-y-0.5 items-center gap-1 text-[11px] leading-none wa-meta">
                            {message.edited && !message.deleted && <span>{t('inbox.edited')}</span>}
                            <span className="tabular-nums" title={when(message.createdAt)}>
                              {clockOf(message.createdAt)}
                            </span>
                            {mine && !message.deleted && <Ticks ack={message.ack} />}
                          </span>
                          )}
                          {mine && !message.deleted && wasRefused(message.ack) && (
                            <p role="alert" className="clear-both mt-1 border-t border-danger/30 pt-1 text-xs font-semibold text-danger-text">
                              {t(`inbox.refused.${refusalOf(message.ack!)}`, { code: -message.ack! })}
                            </p>
                          )}
                          {/* Reactions sit on the bubble's lower edge, as WhatsApp draws them. */}
                          {message.reactions && message.reactions.length > 0 && (
                            <button
                              type="button"
                              disabled={silent || !message.reactable}
                              onClick={(event) => {
                                event.stopPropagation();
                                setReactingTo(message.id);
                              }}
                              className={`absolute -bottom-3.5 ${mine ? 'end-2' : 'start-2'} inline-flex items-center gap-0.5 rounded-full bg-surface px-1.5 py-0.5 text-sm leading-none shadow ring-1 ring-border-subtle`}
                            >
                              {message.reactions.map((entry) => (
                                <span key={entry.emoji} className={entry.mine ? 'drop-shadow' : ''}>
                                  {entry.emoji}
                                </span>
                              ))}
                              {message.reactions.reduce((sum, entry) => sum + entry.count, 0) > 1 && (
                                <span className="ms-0.5 text-[11px] text-content-secondary tabular-nums">
                                  {message.reactions.reduce((sum, entry) => sum + entry.count, 0)}
                                </span>
                              )}
                            </button>
                          )}
                        </div>
                        {/* What can be done to it: shown on hover, always there on a touch screen. */}
                        {!silent && !message.deleted && (!touch || tapped === message.id) && (
                          <span
                            className={`flex shrink-0 items-center gap-0.5 self-center transition-opacity ${
                              touch ? '' : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
                            }`}
                          >
                            {message.reactable && (
                              <span className="relative">
                                <button
                                  type="button"
                                  aria-label={t('inbox.react')}
                                  title={t('inbox.react')}
                                  onClick={() => setReactingTo(message.id)}
                                  className="inline-flex size-7 items-center justify-center rounded-full bg-surface/80 text-content-secondary shadow-sm hover:text-content"
                                >
                                  <SmilePlus className="size-3.5" />
                                </button>
                              </span>
                            )}
                            {may.forward && (message.text || (may.media && message.imageId && (message.mediaKind ?? 'image') === 'image')) && (
                              <button
                                type="button"
                                aria-label={t('inbox.forward')}
                                title={t('inbox.forward')}
                                onClick={() => {
                                  setForwardQuery('');
                                  setForwarding(message);
                                }}
                                className="inline-flex size-7 items-center justify-center rounded-full bg-surface/80 text-content-secondary shadow-sm hover:text-content"
                              >
                                <Forward className="size-3.5" />
                              </button>
                            )}
                            {message.quotable && (
                              <button
                                type="button"
                                aria-label={t('inbox.quote')}
                                title={t('inbox.quote')}
                                onClick={() => {
                                  setQuote(message);
                                  box.current?.focus();
                                }}
                                className="inline-flex size-7 items-center justify-center rounded-full bg-surface/80 text-content-secondary shadow-sm hover:text-content"
                              >
                                <Reply className="size-3.5" />
                              </button>
                            )}
                            {message.text && (
                              <button
                                type="button"
                                aria-label={t('inbox.copy')}
                                title={t('inbox.copy')}
                                onClick={() => {
                                  void navigator.clipboard?.writeText(message.text);
                                  toast.success(t('inbox.copied'));
                                }}
                                className="hidden size-7 items-center justify-center rounded-full bg-surface/80 text-content-secondary shadow-sm hover:text-content sm:inline-flex"
                              >
                                <Copy className="size-3.5" />
                              </button>
                            )}
                            {may.edit && message.editable && (
                              <button
                                type="button"
                                aria-label={t('inbox.edit')}
                                title={t('inbox.edit')}
                                onClick={() => setEditing({ id: message.id, text: message.text })}
                                className="inline-flex size-7 items-center justify-center rounded-full bg-surface/80 text-content-secondary shadow-sm hover:text-content"
                              >
                                <Pencil className="size-3.5" />
                              </button>
                            )}
                            {may.edit && message.deletable && (
                              <button
                                type="button"
                                aria-label={t('inbox.delete')}
                                title={t('inbox.delete')}
                                onClick={() => setDeleting(message)}
                                className="inline-flex size-7 items-center justify-center rounded-full bg-surface/80 text-content-secondary shadow-sm hover:text-danger-text"
                              >
                                <Trash2 className="size-3.5" />
                              </button>
                            )}
                          </span>
                        )}
                        {reactingTo === message.id && (
                          <EmojiSheet
                            emojis={QUICK_REACTIONS}
                            chosen={message.reactions?.find((entry) => entry.mine)?.emoji ?? null}
                            onPick={(emoji) => void react(message, emoji)}
                            onClose={() => setReactingTo(null)}
                            className={`grid-cols-6 ${mine ? 'end-10' : 'start-10'} -mt-12`}
                          />
                        )}
                      </div>
                    </Fragment>
                  );
                })}
              </div>
              {/* Read further up: the way back down, with how many came since. */}
              {below > 0 && (
                <button
                  type="button"
                  onClick={() => toEnd(true)}
                  aria-label={t('inbox.toLatest')}
                  className="absolute bottom-3 end-3 inline-flex size-11 items-center justify-center rounded-full bg-surface text-content-secondary shadow-[var(--shadow-lg)] ring-1 ring-border-subtle hover:text-content"
                >
                  <ChevronDown className="size-5" />
                  <span className="absolute -end-1 -top-1.5 inline-flex min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-bold leading-5 text-white wa-accent-bg">
                    {below}
                  </span>
                </button>
              )}
              {below === 0 && !nearEnd && (
                <button
                  type="button"
                  onClick={() => toEnd(true)}
                  aria-label={t('inbox.toLatest')}
                  className="absolute bottom-3 end-3 inline-flex size-11 items-center justify-center rounded-full bg-surface text-content-secondary shadow-[var(--shadow-lg)] ring-1 ring-border-subtle hover:text-content"
                >
                  <ChevronDown className="size-5" />
                </button>
              )}
              </div>

              {silent ? (
                <p className="flex shrink-0 items-center justify-center gap-1.5 border-t border-border-subtle bg-warning-subtle/40 p-3 text-xs font-medium text-warning-text">
                  <Eye className="size-4" />
                  {t(readOnly ? 'inbox.watchNoAnswer' : 'inbox.noReply')}
                </p>
              ) : (
              <div className="relative shrink-0 space-y-1.5 border-t border-border-subtle bg-surface-sunken px-2 py-2 sm:px-3">
                {found && (
                  <ReplyPicker
                    found={found}
                    active={Math.min(pickIndex, Math.max(0, found.length - 1))}
                    onPick={pickReply}
                    onManage={() => setRepliesOpen(true)}
                  />
                )}
                {people.length > 0 && (
                  <ul
                    role="listbox"
                    aria-label={t('inbox.mention.title')}
                    className="absolute inset-x-2 bottom-full z-30 mb-1 max-h-64 overflow-y-auto overscroll-contain rounded-2xl bg-surface p-1.5 shadow-[var(--shadow-lg)] ring-1 ring-border-subtle sm:inset-x-3 sm:max-w-md"
                  >
                    {people.map((member, index) => (
                      <li key={member.id}>
                        <button
                          type="button"
                          role="option"
                          aria-selected={index === mentionIndex}
                          ref={index === mentionIndex ? (node) => node?.scrollIntoView({ block: 'nearest' }) : undefined}
                          // The box keeps the cursor: the name goes where it is.
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => mention(member.mention!)}
                          className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-1.5 text-start ${
                            index === mentionIndex ? 'bg-surface-sunken' : 'hover:bg-surface-sunken/60'
                          }`}
                        >
                          <Avatar name={member.name} phone={member.phone} size="sm" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-semibold text-content">
                              <bdi>{member.mention!.name}</bdi>
                            </span>
                            {member.phone && member.name && !isVeiled(member.phone) && (
                              <span className="block text-xs text-content-tertiary">
                                <span className="ltr-content inline-block tabular-nums">{phoneOf(member.phone)}</span>
                              </span>
                            )}
                          </span>
                          {member.admin && <Badge tone="success">{t('inbox.groupMake.admin')}</Badge>}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {quote && <QuoteLine message={quote} onClose={() => setQuote(null)} />}
                {file && (
                  <div className="flex items-center gap-3 rounded-xl bg-surface px-3 py-2 ring-1 ring-border-subtle">
                    <FileText className="size-6 shrink-0 text-primary-text" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-content">
                        <bdi>{file.name}</bdi>
                      </span>
                      <span className="ltr-content inline-block text-xs tabular-nums text-content-tertiary">{sizeOf(file.size)}</span>
                    </span>
                    <button
                      type="button"
                      aria-label={t('inbox.fileRemove')}
                      title={t('inbox.fileRemove')}
                      onClick={() => setFile(null)}
                      className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-content-secondary hover:bg-surface-sunken"
                    >
                      <X className="size-4" />
                    </button>
                  </div>
                )}
                {photo && (
                  <div className="relative inline-block">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={photo.preview}
                      alt={t('inbox.photo')}
                      className="h-24 rounded-xl object-cover ring-1 ring-border-subtle"
                    />
                    <button
                      type="button"
                      aria-label={t('inbox.photoRemove')}
                      onClick={() => setPhoto(null)}
                      className="absolute -end-2 -top-2 inline-flex size-7 items-center justify-center rounded-full bg-surface text-content shadow ring-1 ring-border-subtle"
                    >
                      <X className="size-4" />
                    </button>
                  </div>
                )}
                <div className="flex items-end gap-2">
                  {/* The box as WhatsApp draws it: one rounded field, the clip inside it. */}
                  {recordingSince !== null || sendingVoice ? (
                    <div className="flex h-11 min-w-0 flex-1 items-center gap-3 rounded-3xl bg-surface px-3 shadow-sm ring-1 ring-border-subtle">
                      <button
                        type="button"
                        aria-label={t('inbox.voice.cancel')}
                        title={t('inbox.voice.cancel')}
                        disabled={sendingVoice}
                        onClick={() => void stopVoice(false)}
                        className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-content-secondary hover:bg-surface-sunken hover:text-danger-text disabled:opacity-40"
                      >
                        <Trash2 className="size-5" />
                      </button>
                      <span className={`size-2.5 shrink-0 rounded-full bg-red-500 ${sendingVoice ? '' : 'animate-pulse'}`} />
                      <span className="text-sm font-semibold tabular-nums text-content">{sendingVoice ? t('inbox.voice.sending') : voiceClock}</span>
                      <span className="truncate text-xs text-content-tertiary">{sendingVoice ? '' : t('inbox.voice.recording')}</span>
                    </div>
                  ) : (
                  <div className="relative flex min-w-0 flex-1 items-end gap-1 rounded-3xl bg-surface px-1.5 py-1 shadow-sm ring-1 ring-border-subtle focus-within:ring-2 focus-within:ring-[var(--wa-accent)]">
                  <button
                    type="button"
                    aria-label={t('inbox.emoji')}
                    title={t('inbox.emoji')}
                    onClick={() => setEmojiOpen((open) => !open)}
                    className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-content-secondary hover:bg-surface-sunken hover:text-content"
                  >
                    <Smile className="size-5" />
                  </button>
                  {scope && (
                    <button
                      type="button"
                      aria-label={t('inbox.replies.title')}
                      title={t('inbox.replies.title')}
                      onClick={() => setRepliesOpen(true)}
                      className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-content-secondary hover:bg-surface-sunken hover:text-content"
                    >
                      <Zap className="size-5" />
                    </button>
                  )}
                  {!readOnly && (
                    <button
                      type="button"
                      aria-label="معلومات للعميل"
                      title="معلومات للعميل"
                      onClick={() => setInfoOpen(true)}
                      className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-content-secondary hover:bg-surface-sunken hover:text-content"
                    >
                      <Info className="size-5" />
                    </button>
                  )}
                  <InfoDialog
                    open={infoOpen}
                    onClose={() => setInfoOpen(false)}
                    onUse={(text, picture) => {
                      const image = may.media ? picture : undefined;
                      if (image) setFile(null);
                      if (image) setPhoto({ data: image, preview: `data:image/jpeg;base64,${image}` });
                      setDraft((current) => (current.trim() ? `${current.trimEnd()}

${text}` : text));
                      setInfoOpen(false);
                      requestAnimationFrame(() => box.current?.focus());
                    }}
                    onSend={async (text, picture) => {
                      const image = may.media ? picture : undefined;
                      if (!thread) throw new Error('No conversation is open');
                      const next = await api.post<Thread>(`${base}/${thread.id}`, { text, ...(image ? { image } : {}) });
                      setThread((current) => (current?.id === next.id ? next : current));
                      void load();
                    }}
                  />
                  {emojiOpen && (
                    <EmojiSheet
                      emojis={EMOJIS}
                      onPick={putEmoji}
                      onClose={() => setEmojiOpen(false)}
                      className="bottom-full start-0 mb-2 max-h-64 w-[min(22rem,calc(100vw-2rem))] grid-cols-8 overflow-y-auto"
                    />
                  )}
                  <input
                    ref={picker}
                    type="file"
                    accept={ownNumber ? ['image/*', ...FILE_TYPES].join(',') : 'image/*'}
                    className="hidden"
                    onChange={(event) => {
                      void chooseFile(event.target.files?.[0]);
                      event.target.value = '';
                    }}
                  />
                  {may.media && <button
                    type="button"
                    aria-label={t(ownNumber ? 'inbox.fileAdd' : 'inbox.photoAdd')}
                    title={t(ownNumber ? 'inbox.fileAdd' : 'inbox.photoAdd')}
                    onClick={() => picker.current?.click()}
                    className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-content-secondary hover:bg-surface-sunken hover:text-content"
                  >
                    {ownNumber ? <Paperclip className="size-5" /> : <ImagePlus className="size-5" />}
                  </button>}
                  <Textarea
                    ref={box}
                    value={draft}
                    onChange={(event) => {
                      setDraft(event.target.value);
                      setCursor(event.target.selectionStart ?? event.target.value.length);
                      setMentionShut(false);
                    }}
                    onSelect={(event) => setCursor(event.currentTarget.selectionStart ?? 0)}
                    onKeyDown={onKey}
                    onPaste={pastePhoto}
                    rows={1}
                    maxLength={2000}
                    enterKeyHint={touch ? 'enter' : 'send'}
                    placeholder={t(groupOpen ? 'inbox.mention.placeholder' : 'inbox.placeholder')}
                    className="min-h-9 flex-1 resize-none border-0 bg-transparent px-1.5 py-2 text-base shadow-none ring-0 focus:ring-0 focus-visible:ring-0 sm:text-[15px]"
                  />
                  </div>
                  )}
                  {canVoice && !draft.trim() && !photo && !file && recordingSince === null ? (
                    <button
                      type="button"
                      aria-label={t('inbox.voice.record')}
                      title={t('inbox.voice.record')}
                      disabled={sendingVoice}
                      onClick={() => void startVoice()}
                      className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-white shadow-sm transition-opacity disabled:opacity-40 wa-accent-bg"
                    >
                      {sendingVoice ? (
                        <span className="size-5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                      ) : (
                        <Mic className="size-5" />
                      )}
                    </button>
                  ) : (
                  <button
                    type="button"
                    aria-label={t('inbox.send')}
                    title={t('inbox.send')}
                    disabled={sending || (recordingSince === null && !draft.trim() && !photo && !file)}
                    onClick={() => void (recordingSince !== null ? stopVoice(true) : send())}
                    className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-white shadow-sm transition-opacity disabled:opacity-40 wa-accent-bg"
                  >
                    {sending ? (
                      <span className="size-5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                    ) : (
                      <SendHorizontal className="size-5 rtl:-scale-x-100" />
                    )}
                  </button>
                  )}
                </div>
                <p className="hidden text-xs text-content-tertiary md:block">
                  {hint} {t('inbox.pasteHint')}
                </p>
              </div>
              )}
            </>
          )}
        </Card>
        {!activeNotice && profileOpen && thread && scope && (
          // As the notice: a drawer over the page until the screen has room for a third column.
          <div className="fixed inset-0 z-50 flex justify-end xl:static xl:z-auto xl:block" role="dialog" aria-label={t('inbox.profile.title')}>
            <button
              type="button"
              aria-label={t('common.close')}
              onClick={() => setProfileOpen(false)}
              className="absolute inset-0 bg-black/30 backdrop-blur-[1px] xl:hidden"
            />
            <Card className="relative flex h-full w-full flex-col overflow-hidden rounded-none p-0 pb-[env(safe-area-inset-bottom)] shadow-[var(--shadow-lg)] sm:max-w-md xl:h-[calc(100dvh-13.5rem)] xl:max-w-none xl:rounded-2xl xl:pb-0 xl:shadow-none animate-in">
              <CustomerPanel
                scope={scope}
                chatId={thread.id}
                name={thread.name}
                phone={thread.phone}
                group={thread.group}
                candidates={groupsApi ? (rows ?? []) : undefined}
                canGroup={canGroup}
                onMention={(person) => {
                  // On a small screen the panel covers the box.
                  if (!window.matchMedia('(min-width: 1280px)').matches) setProfileOpen(false);
                  mention(person);
                }}
                media={thread.messages.filter((message) => message.imageId && !message.deleted)}
                onOpenPhoto={setViewing}
                onClose={() => setProfileOpen(false)}
              />
            </Card>
          </div>
        )}
        {activeNotice && (
          // A drawer over the page (above the ticker) until the screen is wide enough for a third column.
          <div
            className="fixed inset-0 z-50 flex justify-end xl:static xl:z-auto xl:block"
            role="dialog"
            aria-label={t('inbox.notice.tab')}
          >
            <button
              type="button"
              aria-label={t('common.close')}
              onClick={() => setActiveNotice(null)}
              className="absolute inset-0 bg-black/30 backdrop-blur-[1px] xl:hidden"
            />
            <Card className="relative flex h-full w-full flex-col overflow-hidden rounded-none p-0 pb-[env(safe-area-inset-bottom)] shadow-[var(--shadow-lg)] sm:max-w-md xl:h-[calc(100dvh-13.5rem)] xl:max-w-none xl:rounded-2xl xl:pb-0 xl:shadow-none animate-in">
              <NoticePanel
                noticeId={activeNotice}
                canPay={canPay}
                photos={
                  thread
                    ? thread.messages
                        .filter((message) => message.imageId && message.role === 'customer' && !message.deleted && (message.mediaKind ?? 'image') === 'image')
                        .map((message) => ({ id: message.id, imageId: message.imageId! }))
                        .slice(-12)
                        .reverse()
                    : []
                }
                onClose={() => setActiveNotice(null)}
                onChanged={() => void loadNotices()}
                onDraft={(chatId, text) => {
                  // The customer's conversation, open, with the words in its box to read over.
                  if (selected !== chatId) {
                    openChat(chatId);
                  }
                  take({ ...BLANK, draft: text });
                  setActiveNotice(null);
                  requestAnimationFrame(() => box.current?.focus());
                }}
              />
            </Card>
          </div>
        )}
      </div>
      {viewing && photos.some((photo) => photo.src === viewing) ? (
        <PhotoViewer
          photos={photos}
          index={Math.max(0, photos.findIndex((photo) => photo.src === viewing))}
          onIndex={(index) => setViewing(photos[index]?.src ?? null)}
          onClose={() => setViewing(null)}
          onGoTo={(messageId) => {
            setViewing(null);
            setProfileOpen(false);
            requestAnimationFrame(() => jumpTo(messageId));
          }}
          words={{
            photo: t('inbox.photo'),
            goTo: t('inbox.viewer.goTo'),
            zoomIn: t('inbox.viewer.zoomIn'),
            zoomOut: t('inbox.viewer.zoomOut'),
            rotate: t('inbox.viewer.rotate'),
            previous: t('inbox.viewer.previous'),
            next: t('inbox.viewer.next'),
            close: t('common.close'),
            save: t('inbox.viewer.save'),
          }}
        />
      ) : (
        <Lightbox src={viewing} onClose={() => setViewing(null)} label={t('inbox.photo')} />
      )}
      {scope && (
        <>
          <RepliesDialog
            open={repliesOpen}
            onClose={() => setRepliesOpen(false)}
            replies={replies}
            canShare={canShare}
            onSave={saveReply}
            onRemove={(id) => void removeReply(id)}
          />
          <LabelsDialog
            open={labelsOpen}
            onClose={() => setLabelsOpen(false)}
            labels={org.labels}
            onSave={saveLabel}
            onRemove={(id) => void removeLabel(id)}
          />
          {canHide && (
            <HideDialog
              open={hideFor !== null}
              chatName={((row) => row?.name ?? row?.phone ?? '')(rows?.find((row) => row.id === hideFor))}
              people={staff}
              hidden={Boolean(rows?.find((row) => row.id === hideFor)?.hidden)}
              from={rows?.find((row) => row.id === hideFor)?.hiddenFrom ?? []}
              onClose={() => setHideFor(null)}
              onSave={(from) => setHidden(hideFor!, true, from)}
            />
          )}
        </>
      )}
      <Dialog
        open={forwarding !== null}
        onClose={() => setForwarding(null)}
        title={t('inbox.forwardTitle')}
        description={forwarding?.text ? forwarding.text.slice(0, 120) : t('inbox.photo')}
      >
        <div className="space-y-2">
          <Input
            value={forwardQuery}
            onChange={(event) => setForwardQuery(event.target.value)}
            placeholder={t('inbox.search')}
            iconStart={<Search className="size-4" />}
          />
          <ul className="max-h-[50vh] divide-y divide-border-subtle overflow-y-auto rounded-xl ring-1 ring-border-subtle">
            {(rows ?? [])
              .filter((row) => row.id !== thread?.id)
              .filter((row) => {
                const words = forwardQuery.trim();
                if (!words) return true;
                const digits = words.replace(/\D/g, '');
                return (row.name ?? '').includes(words) || (Boolean(digits) && searchable(row.phone).includes(digits));
              })
              .slice(0, 60)
              .map((row) => (
                <li key={row.id}>
                  <button
                    type="button"
                    disabled={forwardingTo !== null}
                    onClick={() => void forwardTo(row.id)}
                    className="flex w-full items-center gap-3 px-3 py-2 text-start hover:bg-surface-sunken disabled:opacity-60"
                  >
                    <Avatar name={row.name} phone={row.phone} group={row.group} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-content">
                        {row.name ?? <span className="ltr-content tabular-nums">{phoneOf(row.phone)}</span>}
                      </span>
                      {row.name && row.phone && !isVeiled(row.phone) && (
                        <span className="ltr-content block text-xs tabular-nums text-content-tertiary">{phoneOf(row.phone)}</span>
                      )}
                    </span>
                    {forwardingTo === row.id ? (
                      <span className="size-4 animate-spin rounded-full border-2 border-border-base border-t-primary" />
                    ) : (
                      <Forward className="size-4 text-content-tertiary" />
                    )}
                  </button>
                </li>
              ))}
          </ul>
        </div>
      </Dialog>
      <Dialog
        open={numberGroups !== null}
        onClose={() => setNumberGroups(null)}
        title={t('inbox.numberGroups')}
        description={t('inbox.numberGroupsHint')}
      >
        {numberGroups === 'loading' ? (
          <Skeleton className="h-48 w-full" />
        ) : Array.isArray(numberGroups) && numberGroups.length === 0 ? (
          <p className="py-6 text-center text-sm text-content-tertiary">{t('inbox.numberGroupsNone')}</p>
        ) : Array.isArray(numberGroups) ? (
          <div className="space-y-2">
            <Input
              value={groupQuery}
              onChange={(event) => setGroupQuery(event.target.value)}
              placeholder={t('inbox.search')}
              iconStart={<Search className="size-4" />}
            />
            <ul className="max-h-[55vh] divide-y divide-border-subtle overflow-y-auto rounded-xl ring-1 ring-border-subtle">
              {numberGroups
                .filter((group) => !groupQuery.trim() || group.name.includes(groupQuery.trim()))
                .map((group) => (
                  <li key={group.chat} className="flex items-center gap-2 px-3 py-2">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-primary-text">
                      <Users className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-content">{group.name}</span>
                      <span className="block text-[11px] text-content-tertiary">
                        {t('inbox.groupMembers', { count: group.size })}
                        {group.followed && <> · <span className="font-semibold text-success-text">{t('inbox.groupFollowing')}</span></>}
                      </span>
                    </span>
                    {group.followed && (
                      <button
                        type="button"
                        disabled={following === group.chat}
                        onClick={() => void follow(group.chat, false)}
                        className="shrink-0 rounded-full px-2 py-1 text-[11px] font-semibold text-content-tertiary hover:bg-danger-subtle hover:text-danger-text"
                      >
                        {t('inbox.groupUnfollow')}
                      </button>
                    )}
                    <Button size="sm" loading={following === group.chat} onClick={() => void follow(group.chat, true)}>
                      {t('inbox.groupOpen')}
                    </Button>
                  </li>
                ))}
            </ul>
          </div>
        ) : null}
      </Dialog>
      {makingGroup && (
        <NewGroupDialog
          candidates={rows ?? []}
          onClose={() => setMakingGroup(false)}
          onMade={(id) => {
            setListView('groups');
            openChat(id);
            void load();
          }}
        />
      )}
      <Dialog
        open={fresh.open}
        onClose={() => setFresh((current) => ({ ...current, open: false }))}
        title={t('inbox.newChatTitle')}
        description={t('inbox.newChatHint')}
        footer={
          <Button
            icon={<SendHorizontal className="rtl:-scale-x-100" />}
            loading={starting}
            disabled={!fresh.phone.trim() || !fresh.text.trim()}
            onClick={() => void start()}
          >
            {t('inbox.newChatSend')}
          </Button>
        }
      >
        <div className="space-y-3">
          <Field label={t('inbox.newChatPhone')} hint={t('inbox.newChatPhoneHint')} required>
            {(field) =>
              fresh.open ? (
                <PhoneWithCountry
                  id={field.id}
                  autoFocus
                  onChange={(phone) => setFresh((current) => ({ ...current, phone }))}
                />
              ) : null
            }
          </Field>
          <Field label={t('inbox.newChatText')} required>
            {(field) => (
              <Textarea
                {...field}
                rows={4}
                maxLength={2000}
                value={fresh.text}
                onChange={(event) =>
                  setFresh((current) => ({ ...current, text: event.target.value }))
                }
              />
            )}
          </Field>
        </div>
      </Dialog>
      {/* --- A sent message, put right for the customer too --------------- */}
      <Dialog
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={t('inbox.editTitle')}
        description={t('inbox.editHint')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditing(null)} disabled={changing}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              loading={changing}
              disabled={!editing?.text.trim()}
              onClick={() =>
                editing && void change({ messageId: editing.id, text: editing.text.trim() })
              }
            >
              {t('common.save')}
            </Button>
          </>
        }
      >
        <Field label={t('inbox.message')}>
          {(props) => (
            <Textarea
              {...props}
              rows={4}
              value={editing?.text ?? ''}
              onChange={(event) => editing && setEditing({ ...editing, text: event.target.value })}
            />
          )}
        </Field>
      </Dialog>
      <ConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && void change({ messageId: deleting.id, delete: true })}
        title={t('inbox.deleteTitle')}
        message={t('inbox.deleteHint')}
        confirmLabel={t('inbox.delete')}
        cancelLabel={t('common.cancel')}
        loading={changing}
      />
    </div>
  );
}

interface Link {
  status: 'OFF' | 'CONNECTING' | 'WAITING_QR' | 'CONNECTED';
  qrImage: string | null;
  pairingCode: string | null;
  number: string | null;
  error: string | null;
}

/** Each person's own number kept from before, and the bot's conversations: read only. */
interface Watched {
  numbers: { id: string; nameAr: string; nameEn: string; chats: number; unread: number }[];
  private: { chats: number; unread: number };
}

/**
 * The customer inbox: the company's number, answered from here by everyone with
 * the inbox. Whoever watches the office's conversations also reads the tellers'
 * own numbers kept from before and the bot's — chosen at the top, and never
 * answered from here, nor marked read.
 */
export function InboxView({
  canWatch = false,
  canGroup = false,
  canNotice = true,
  canPay = true,
  canLinkCustomers = false,
  monitor = false,
  may = ALL,
}: {
  canWatch?: boolean;
  canGroup?: boolean;
  canNotice?: boolean;
  canPay?: boolean;
  /** May give a group to a customer: who may also look customers up. */
  canLinkCustomers?: boolean;
  monitor?: boolean;
  may?: InboxRights;
}) {
  const { t, locale } = useLocale();
  const [view, setView] = useState('mine');
  const [watched, setWatched] = useState<Watched | null>(null);

  useEffect(() => {
    if (!canWatch) return;
    const read = () =>
      void api
        .get<Watched>('/api/inbox/watch')
        .then(setWatched)
        .catch(() => undefined);
    read();
    const timer = setInterval(() => {
      if (!document.hidden) read();
    }, 60_000);
    return () => clearInterval(timer);
  }, [canWatch]);

  const picker = canWatch ? (
    <label className="flex h-10 items-center gap-2 rounded-xl bg-surface-sunken px-3 ring-1 ring-border-subtle">
      <Eye className="size-4 shrink-0 text-content-tertiary" />
      <span className="sr-only">{t('inbox.watchWhose')}</span>
      <select
        value={view}
        onChange={(event) => setView(event.target.value)}
        className="h-full min-w-0 bg-transparent text-sm font-semibold text-content outline-none"
      >
        <option value="mine">{t('inbox.watchMine')}</option>
        <option value="private">
          {t('inbox.watchPrivate')}
          {watched?.private.unread ? ` (${watched.private.unread})` : ''}
        </option>
        {(watched?.numbers ?? []).filter((number) => number.id !== OFFICE).map((number) => (
          <option key={number.id} value={number.id}>
            {(locale === 'ar' ? number.nameAr : number.nameEn) +
              ` · ${t('inbox.watchChats', { count: number.chats })}` +
              (number.unread ? ` (${number.unread})` : '')}
          </option>
        ))}
      </select>
    </label>
  ) : null;

  if (view === 'mine') {
    return (
      <Conversations
        key="mine"
        base="/api/inbox/mine"
        tabs={picker}
        listTop={<CompanyNumber canLink={canWatch} />}
        hint={t('inbox.hintMine')}
        groupsApi={may.groups ? '/api/inbox/mine/groups' : undefined}
        notices={canNotice}
        canPay={canPay}
        canShare={canWatch}
        canHide={canWatch}
        canGroup={canGroup}
        customerLinks={{ link: canLinkCustomers }}
        monitor={monitor}
        may={may}
      />
    );
  }
  return (
    <Conversations
      key={view}
      base={`/api/inbox/watch/${view}`}
      tabs={picker}
      hint=""
      readOnly
      may={may}
    />
  );
}

/** The conversations of the company's number are kept under this owner. */
const OFFICE = 'office';

/** The company's number: linked once by the manager, by QR or code; shown to everyone while it is. */
function CompanyNumber({ canLink }: { canLink: boolean }) {
  const { t } = useLocale();
  const toast = useToast();
  const [link, setLink] = useState<Link | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [byNumber, setByNumber] = useState(false);
  const [phone, setPhone] = useState('');

  const failure = useCallback(
    (cause: unknown) =>
      toast.error(
        t('errors.title'),
        cause instanceof ApiError
          ? say(t, cause.messageKey, cause.params) || cause.message
          : t('errors.generic'),
      ),
    [toast, t],
  );

  const read = useCallback(async () => {
    try {
      setLink(await api.get<Link>('/api/inbox/mine/link'));
    } catch (cause) {
      failure(cause);
    }
  }, [failure]);

  // Quick while a QR waits or the link comes up; slow once it is settled.
  const settled = link?.status === 'CONNECTED' || link?.status === 'OFF';
  useEffect(() => {
    void read();
    const timer = setInterval(
      () => {
        if (!document.hidden) void read();
      },
      settled ? 30_000 : 2_000,
    );
    return () => clearInterval(timer);
  }, [read, settled]);

  const act = async (action: 'start' | 'unlink', withPhone?: string) => {
    setBusy(true);
    try {
      setLink(
        await api.post<Link>('/api/inbox/mine/link', {
          action,
          ...(withPhone ? { phone: withPhone } : {}),
        }),
      );
    } catch (cause) {
      failure(cause);
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };

  if (!link) return null;

  if (link.status === 'CONNECTED') {
    return (
      <div className="flex shrink-0 items-center gap-2 border-b border-border-subtle bg-success-subtle/50 px-3 py-2 text-sm">
        <Smartphone className="size-4 shrink-0 text-success-text" />
        <span className="min-w-0 flex-1 truncate">
          {t('inbox.mineLinked')}{' '}
          <span className="ltr-content font-semibold tabular-nums">+{link.number}</span>
        </span>
        {canLink && (
          <Button
            size="sm"
            variant="ghost"
            icon={<Unlink />}
            aria-label={t('inbox.mineUnlink')}
            onClick={() => setConfirming(true)}
          />
        )}
        <ConfirmDialog
          open={confirming}
          onClose={() => setConfirming(false)}
          onConfirm={() => void act('unlink')}
          title={t('inbox.mineUnlink')}
          message={t('inbox.mineUnlinkHint')}
          confirmLabel={t('inbox.mineUnlink')}
          cancelLabel={t('common.cancel')}
          tone="danger"
          loading={busy}
        />
      </div>
    );
  }

  // Linking is the manager's: everyone else is told it is not linked.
  if (!canLink) {
    return (
      <div className="shrink-0 border-b border-border-subtle p-4 text-center">
        <p className="text-sm text-content-secondary">
          {link.status === 'CONNECTING' ? t('inbox.mineConnecting') : t('inbox.mineNotLinked')}
        </p>
      </div>
    );
  }

  const code = link.pairingCode;
  const waiting = link.status === 'WAITING_QR';
  const toggle = (
    <button
      type="button"
      onClick={() => setByNumber((current) => !current)}
      className="block w-full text-sm font-medium text-primary-text hover:underline"
    >
      {byNumber ? t('inbox.mineByQr') : t('inbox.mineByNumber')}
    </button>
  );

  // The code WhatsApp gave for the number: typed on the phone, it links.
  if (waiting && code) {
    return (
      <div className="shrink-0 space-y-3 border-b border-border-subtle p-4 text-center">
        <p className="text-sm text-content-secondary">{t('inbox.minePairCodeIs')}</p>
        <p
          dir="ltr"
          className="select-all font-mono text-3xl font-bold tracking-[0.2em] text-content"
        >
          {code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code}
        </p>
        <p className="text-sm text-content-secondary">{t('inbox.minePairSteps')}</p>
      </div>
    );
  }

  // Not coming back — WhatsApp refusing the number, say — so it can be unlinked from here and another linked.
  if (link.status === 'CONNECTING') {
    return (
      <div className="shrink-0 space-y-3 border-b border-border-subtle p-4 text-center">
        <p className="pt-3 text-sm text-content-secondary">{t('inbox.mineConnecting')}</p>
        {link.error === 'refused' && (
          <p className="rounded-xl bg-warning-subtle px-3 py-2 text-xs text-warning-text">{t('inbox.mineRefused')}</p>
        )}
        <Button size="sm" variant="ghost" icon={<Unlink />} onClick={() => setConfirming(true)}>
          {t('inbox.mineUnlink')}
        </Button>
        <ConfirmDialog
          open={confirming}
          onClose={() => setConfirming(false)}
          onConfirm={() => void act('unlink')}
          title={t('inbox.mineUnlink')}
          message={t('inbox.mineUnlinkHint')}
          confirmLabel={t('inbox.mineUnlink')}
          cancelLabel={t('common.cancel')}
          tone="danger"
          loading={busy}
        />
      </div>
    );
  }

  return (
    <div className="shrink-0 space-y-3 border-b border-border-subtle p-4 text-center">
      {!waiting && <p className="text-sm text-content-secondary">{t('inbox.mineIntro')}</p>}
      {link.error === 'loggedOut' && !waiting && (
        <p className="text-xs text-warning-text">{t('inbox.mineLoggedOut')}</p>
      )}
      {link.error === 'pairFailed' && (
        <p className="text-xs text-warning-text">{t('inbox.minePairFailed')}</p>
      )}
      {byNumber ? (
        <div className="space-y-2 text-start">
          <Input
            dir="ltr"
            inputMode="tel"
            autoComplete="tel"
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
            placeholder="+970599123456"
            aria-label={t('inbox.minePhone')}
          />
          <p className="text-xs text-content-tertiary">{t('inbox.minePhoneHint')}</p>
          <Button
            fullWidth
            icon={<Smartphone />}
            loading={busy}
            disabled={phone.replace(/\D/g, '').length < 8}
            onClick={() => void act('start', phone)}
          >
            {t('inbox.minePairGet')}
          </Button>
        </div>
      ) : waiting && link.qrImage ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={link.qrImage}
            alt={t('inbox.mineQrAlt')}
            className="mx-auto size-56 rounded-xl bg-white p-2"
          />
          <p className="text-sm text-content-secondary">{t('inbox.mineScan')}</p>
        </>
      ) : (
        <Button icon={<QrCode />} loading={busy} onClick={() => void act('start')}>
          {t('inbox.mineLink')}
        </Button>
      )}
      {toggle}
    </div>
  );
}

/** The words looked for, marked where they are in what was found. */
function Highlight({ text, term }: { text: string; term: string }) {
  const word = term.trim().split(/\s+/)[0] ?? '';
  const at = word ? text.toLowerCase().indexOf(word.toLowerCase()) : -1;
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <mark className="rounded bg-warning-subtle px-0.5 text-content">{text.slice(at, at + word.length)}</mark>
      {text.slice(at + word.length)}
    </>
  );
}
