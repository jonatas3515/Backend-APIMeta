import { useEffect, useState, useRef, useMemo } from 'react';
import { supabase } from '../lib/supabaseClient';
import { apiCall } from '../lib/apiClient';
import { useAuth } from '../lib/useAuth';
import { formatPhone } from '../lib/formatters';
import { displayClientName } from '../lib/clientDisplay';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts';
import { maybeNotify } from '../lib/notifications';
import LegalClassification from './LegalClassification';
import RemindersPanel from './RemindersPanel';
import DocumentGenerator from './DocumentGenerator';
import CustomerProfilePanel from './CustomerProfilePanel';
import SignaturePanel from './SignaturePanel';
import FeatureGate from './FeatureGate';
import CaseSuggestionBanner from './CaseSuggestionBanner';
import NavIcon from './NavIcons';
import CaseCreationModal from './CaseCreationModal';
import CaseLinkModal from './CaseLinkModal';
import { navigateToCase, buildInternalUrl } from '../lib/router';
import { FUNNEL_STAGES, normalizeFunnelStage } from '../lib/funnelStages';
import { sortMessagesBySequence } from '../lib/messageMeta';
import { resolveMediaKind, getFileExtension, normalizeWhatsAppMime, MEDIA_MAX_BYTES } from '../lib/mediaKind';
import LinkifiedText, { collectUrlsFromMessages } from './LinkifiedText';
import { useToast } from '../lib/useToast';
import ConfirmModal from './ConfirmModal';

function hashId(value) {
  let h = 0xdeadbeef;
  const s = String(value);
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 2654435761);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function chatLog(event, meta) {
  try {
    console.log(JSON.stringify({ ts: new Date().toISOString(), event, ...meta }));
  } catch {}
}

function isSameDay(a, b) {
  return a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();
}

function formatDateLabel(date) {
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);

  if (isSameDay(date, today)) return 'Hoje';
  if (isSameDay(date, yesterday)) return 'Ontem';
  return date.toLocaleDateString('pt-BR');
}

export default function ChatWindow({ conversation, onConversationUpdate, onBack }) {
  const { addToast } = useToast();
  const [confirmDeleteMsgs, setConfirmDeleteMsgs] = useState(false);
  const [activePanel, setActivePanel] = useState('');
  const topBarRef = useRef(null);
  const [messages, setMessages] = useState([]);
  const [newMessage, setNewMessage] = useState('');
  const [internalNotes, setInternalNotes] = useState(conversation.internal_notes || '');
  const [savingNotes, setSavingNotes] = useState(false);
  const [confidential, setConfidential] = useState(conversation.confidential || false);
  const [savingConfidential, setSavingConfidential] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [mode, setMode] = useState(conversation.mode);
  const [funnelStage, setFunnelStage] = useState(normalizeFunnelStage(conversation.funnel_stage) || 'lead_novo');
  const [savingStage, setSavingStage] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showPauseMenu, setShowPauseMenu] = useState(false);
  const [showActionsMenu, setShowActionsMenu] = useState(false);
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [mediaRecorder, setMediaRecorder] = useState(null);
  const [pendingFile, setPendingFile] = useState(null);
  const [pendingFilePreview, setPendingFilePreview] = useState(null);
  const [pendingFilePreviewError, setPendingFilePreviewError] = useState(false);
  const [pendingAudio, setPendingAudio] = useState(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [searchTerm, setSearchTerm] = useState('');
  const [expandedTranscript, setExpandedTranscript] = useState(null);
  const [expandedMedia, setExpandedMedia] = useState(null);
  const [selectedMessages, setSelectedMessages] = useState(new Set());
  const [selectionMode, setSelectionMode] = useState(false);
  const [showScrollButton, setShowScrollButton] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState('');
  const [activeCase, setActiveCase] = useState(null);
  const [showCaseCreationModal, setShowCaseCreationModal] = useState(false);
  const [showCaseLinkModal, setShowCaseLinkModal] = useState(false);
  const [userRole, setUserRole] = useState(null);
  const [sendNotice, setSendNotice] = useState(null);
  const [channelStatus, setChannelStatus] = useState(null);
  const { office } = useAuth();
  const activeConversationIdRef = useRef(null);
  const activeRequestIdRef = useRef(0);

  useEffect(() => {
    if (!copyFeedback) return;
    const t = setTimeout(() => setCopyFeedback(''), 2000);
    return () => clearTimeout(t);
  }, [copyFeedback]);

  // Buscar caso ativo vinculado
  useEffect(() => {
    if (conversation?.id) {
      fetchActiveCase();
    }
  }, [conversation?.id]);

  // Buscar role do usuário
  useEffect(() => {
    const fetchUserRole = async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (user) {
          const { data, error } = await supabase
            .from('users')
            .select('role')
            .eq('auth_user_id', user.id)
            .maybeSingle();
          
          if (!error && data) {
            setUserRole(data.role || null);
          }
        }
      } catch (err) {
        console.error('[CHAT] Erro ao buscar role:', err);
      }
    };
    fetchUserRole();
  }, []);

  // Status do canal WhatsApp do escritório (plano + Meta conectada) — aviso
  // proativo no composer sem depender de erro no envio.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiCall('/api/office/whatsapp-status');
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (!cancelled) setChannelStatus(data);
      } catch (_) {}
    })();
    return () => { cancelled = true; };
  }, [office?.id]);

  const fetchActiveCase = async () => {
    try {
      const response = await apiCall(`/api/cases/active?conversation_id=${conversation.id}`);
      if (response.ok) {
        const data = await response.json();
        setActiveCase(data);
      }
    } catch (err) {
      console.error('[CHAT] Erro ao buscar caso ativo:', err);
    }
  };

  const handleCaseCreated = (caseId) => {
    navigateToCase(caseId);
    fetchActiveCase();
  };

  const handleCaseLinked = (caseId) => {
    navigateToCase(caseId);
    fetchActiveCase();
  };

  const handleOpenCase = () => {
    if (activeCase) {
      navigateToCase(activeCase.id);
    }
  };

  const messagesEndRef = useRef(null);
  const scrollContainerRef = useRef(null);
  const isAtBottomRef = useRef(true);
  const initialScrollDoneRef = useRef(false);

  // Atalhos contextuais do chat
  useKeyboardShortcuts([
    {
      keys: ['m'],
      handler: async () => {
        try {
          const { error } = await supabase
            .from('conversations')
            .update({ unread: false })
            .eq('id', conversation.id);
          if (error) throw error;
          if (onConversationUpdate) onConversationUpdate();
        } catch (err) {
          console.error('[CHAT] Erro ao marcar como lida:', err);
        }
      }
    },
    {
      keys: ['esc'],
      handler: () => {
        if (showEmojiPicker) {
          setShowEmojiPicker(false);
        } else if (activePanel) {
          setActivePanel('');
        } else if (showPauseMenu) {
          setShowPauseMenu(false);
        }
      }
    }
  ]);

  // Sincroniza o mode local com a conversa atual
  useEffect(() => {
    setMode(conversation.mode);
  }, [conversation.id, conversation.mode]);

  // Sincroniza a etapa do funil local com a conversa atual
  useEffect(() => {
    setFunnelStage(normalizeFunnelStage(conversation.funnel_stage) || 'lead_novo');
  }, [conversation.id, conversation.funnel_stage]);

  // Sincroniza notas internas e sigilo ao trocar de conversa
  useEffect(() => {
    setInternalNotes(conversation.internal_notes || '');
    setConfidential(conversation.confidential || false);
  }, [conversation.id, conversation.internal_notes, conversation.confidential]);

  const handleFunnelStageChange = async (e) => {
    const newStage = e.target.value;
    if (!newStage || newStage === funnelStage || savingStage) return;

    setSavingStage(true);
    try {
      const res = await apiCall('/api/funnel', {
        method: 'PATCH',
        body: JSON.stringify({
          conversation_id: conversation.id,
          new_stage: newStage,
          reason: 'Movido via Chat'
        })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setFunnelStage(newStage);
      if (onConversationUpdate) onConversationUpdate();
    } catch (err) {
      console.error('[CHAT] Erro ao mudar etapa do funil:', err);
    } finally {
      setSavingStage(false);
    }
  };

  const handleOpenFunnel = () => {
    if (typeof window !== 'undefined') {
      window.location.href = buildInternalUrl({ tab: 'funnel', conversationId: conversation.id });
    }
  };
  const fileInputRef = useRef(null);

  // Fechar painel ao clicar fora da barra superior
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (topBarRef.current && !topBarRef.current.contains(e.target)) {
        setActivePanel('');
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);
  
  const emojis = [
    // Smileys e pessoas
    '😀', '😃', '😄', '😁', '😆', '😅', '🤣', '😂', '🙂', '🙃',
    '😉', '😊', '😇', '🥰', '😍', '🤩', '😘', '😗', '😚', '😙',
    '😋', '😛', '😜', '🤪', '😝', '🤑', '🤗', '🤭', '🤫', '🤔',
    '🤐', '🤨', '😐', '😑', '😶', '😏', '😒', '🙄', '😬', '🤥',
    '😌', '😔', '😪', '🤤', '😴', '😷', '🤒', '🤕', '🤢', '🤮',
    '🤧', '🥵', '🥶', '😵', '🤯', '🤠', '🥳', '😎', '🤓', '🧐',
    
    // Gestos e mãos
    '👍', '👎', '👌', '✌️', '🤞', '🤝', '👏', '🙌', '👐', '🤲',
    '🙏', '✍️', '💪', '🦾', '🦿', '🦵', '🦶', '👂', '🦻', '👃',
    '👋', '🤚', '🖐️', '✋', '🖖', '👊', '✊', '🤛', '🤜', '🤟',
    
    // Corações e símbolos
    '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '💔',
    '❣️', '💕', '💞', '💓', '💗', '💖', '💘', '💝', '💟', '☮️',
    
    // Advocacia e trabalho
    '⚖️', '📄', '📝', '💼', '📁', '📂', '🗂️', '📋', '📊', '📈',
    '📉', '🗓️', '📆', '📅', '🗒️', '📇', '📌', '📍', '✂️', '🖊️',
    
    // Outros úteis
    '✅', '❌', '⭐', '🎯', '💯', '🔥', '💡', '💬', '💭', '🗨️',
    '📢', '📣', '🔔', '🔕', '📞', '📱', '💻', '⌨️', '🖱️', '🖨️',
    '📧', '📩', '📨', '✉️', '📮', '📪', '📫', '📬', '📭', '🏛️',
    
    // Animais
    '🐶', '🐱', '🐭', '🐹', '🐰', '🦊', '🐻', '🐼', '🐨', '🐯',
    '🦁', '🐮', '🐷', '🐸', '🐵', '🐔', '🐧', '🐦', '🐤', '🦆',
    
    // Comida
    '🍎', '🍊', '🍋', '🍌', '🍉', '🍇', '🍓', '🍑', '🍒', '🍍',
    '🥥', '🥝', '🍅', '🥑', '🍆', '🥔', '🥕', '🌽', '🌶️', '🥒',
    '☕', '🍵', '🧃', '🥤', '🍺', '🍻', '🥂', '🍷', '🥃', '🍹',
    
    // Atividades
    '⚽', '🏀', '🏈', '⚾', '🥎', '🎾', '🏐', '🏉', '🥏', '🎱',
    '🏓', '🏸', '🏒', '🏑', '🥍', '🏏', '🥅', '⛳', '🏹', '🎣',
    
    // Viagens
    '🚗', '🚕', '🚙', '🚌', '🚎', '🏎️', '🚓', '🚑', '🚒', '🚐',
    '🚚', '🚛', '🚜', '🛴', '🚲', '🛵', '🏍️', '🛺', '🚨', '🚔',
    '✈️', '🛫', '🛬', '🚁', '🛩️', '🚀', '🛸', '🚂', '🚆', '🚇',
    
    // Objetos
    '⌚', '🖥️', '🖲️', '💽', '💾', '💿', '📷', '📹', '🎥', '🕰️',
    '☎️', '📟', '📠', '📺', '📻', '🎙️', '🎚️', '🎛️', '🧭', '⏰',
    '⏱️', '⏲️', '⏳', '⌛', '📡', '🔋', '🔌', '🔍', '🔦', '🕯️',
    
    // Símbolos
    '💰', '💴', '💵', '💶', '💷', '💸', '💳', '🧾', '💎', '📎',
    '🔨', '⚒️', '🛠️', '⛏️', '🔧', '🔩', '⚙️', '🗜️', '⚗️', '🔬',
    '🔭', '📏', '📐', '🧮', '🧲', '🧪', '🧫', '🧬', '🦠', '🧯'
  ];

  useEffect(() => {
    if (!conversation?.id) {
      setMessages([]);
      setLoading(false);
      return;
    }

    activeConversationIdRef.current = conversation.id;
    activeRequestIdRef.current = 0;
    initialScrollDoneRef.current = false;
    isAtBottomRef.current = true;
    setMessages([]);
    setLoading(true);
    chatLog('chat_conversation_selected', {
      selected_conversation_id_hash: hashId(conversation.id)
    });
    fetchMessages();

    // Real-time via Supabase
    const subscription = supabase
      .channel(`chat-messages-${conversation.id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
          filter: `conversation_id=eq.${conversation.id}`,
        },
        (payload) => {
          const msg = payload.new;
          const msgConversationId = msg?.conversation_id;

          if (!msgConversationId || activeConversationIdRef.current !== msgConversationId) {
            chatLog('chat_realtime_discarded', {
              realtime_conversation_id_hash: hashId(msgConversationId),
              active_conversation_id_hash: hashId(activeConversationIdRef.current),
              message_id_hash: hashId(msg?.id),
              realtime_event_discarded: true
            });
            return;
          }

          chatLog('chat_realtime_received', {
            selected_conversation_id_hash: hashId(conversation.id),
            realtime_conversation_id_hash: hashId(msgConversationId),
            message_id_hash: hashId(msg?.id),
            wa_message_id_hash: hashId(msg?.wa_message_id),
            direction: msg?.direction,
            sender_type: msg?.sender_type,
            message_type: msg?.content_type,
            media_type: msg?.media_type,
            text_present: !!msg?.text,
            media_url_present: !!msg?.media_url,
            realtime_received: new Date().toISOString()
          });

          setMessages((prev) => {
            const isDuplicate = prev.some((m) =>
              m.id === msg.id ||
              (msg.wa_message_id && m.wa_message_id === msg.wa_message_id) ||
              (msg.source_message_id && m.source_message_id === msg.source_message_id)
            );
            if (isDuplicate) {
              chatLog('chat_duplicate_discarded', {
                duplicate_message_discarded: true,
                message_id_hash: hashId(msg?.id)
              });
              return prev;
            }
            if (activeConversationIdRef.current !== msgConversationId) return prev;
            return sortMessagesBySequence([...prev, msg]);
          });

          // Notificar usuário de nova mensagem
          if (msg && msg.sender_type === 'client') {
            maybeNotify({
              title: `Nova mensagem de ${formatPhone(msg.sender_id)}`,
              body: msg.text?.slice(0, 100) || 'Mensagem recebida',
              tag: `msg-${msg.id}`,
              onClick: () => {
                window.focus();
              }
            });
          }
        }
      )
      .subscribe();

    // Fallback de polling rápido (2s) para garantir sincronia
    const pollInterval = setInterval(fetchMessages, 2000);

    return () => {
      subscription.unsubscribe();
      clearInterval(pollInterval);
    };
  }, [conversation?.id]);

  useEffect(() => {
    if (!scrollContainerRef.current || !messagesEndRef.current) return;

    const shouldScroll = !initialScrollDoneRef.current || isAtBottomRef.current;

    if (shouldScroll) {
      messagesEndRef.current.scrollIntoView({ behavior: initialScrollDoneRef.current ? 'smooth' : 'auto' });
      initialScrollDoneRef.current = true;
      isAtBottomRef.current = true;
    }
  }, [messages]);

  const fetchMessages = async () => {
    const conversationId = conversation?.id;
    if (!conversationId) return;

    const requestId = ++activeRequestIdRef.current;
    const requestedConversationIdHash = hashId(conversationId);

    try {
      const { data, error } = await supabase
        .from('messages')
        .select('*')
        .eq('conversation_id', conversationId)
        .order('created_at', { ascending: false })
        .limit(200);

      if (error) throw error;
      const fetched = data || [];
      const filtered = fetched.filter((m) => m.conversation_id === conversationId);

      if (filtered.length !== fetched.length) {
        chatLog('chat_messages_unexpected_conversation', {
          selected_conversation_id_hash: requestedConversationIdHash,
          requested_conversation_id_hash: requestedConversationIdHash,
          returned_conversation_id_hash: hashId(filtered[0]?.conversation_id),
          messages_returned_count: fetched.length,
          messages_after_filter_count: filtered.length
        });
      }

      if (activeConversationIdRef.current !== conversationId) {
        chatLog('chat_messages_stale_discarded', {
          active_request_id: requestId,
          requested_conversation_id_hash: requestedConversationIdHash,
          active_conversation_id_hash: hashId(activeConversationIdRef.current),
          stale_response_discarded: true
        });
        return;
      }

      setMessages((prev) => {
        if (activeConversationIdRef.current !== conversationId) {
          chatLog('chat_messages_set_skipped', {
            active_request_id: requestId,
            requested_conversation_id_hash: requestedConversationIdHash,
            active_conversation_id_hash: hashId(activeConversationIdRef.current),
            stale_response_discarded: true
          });
          return prev;
        }
        const merged = new Map();
        filtered.forEach((m) => merged.set(m.id, m));
        prev.forEach((m) => merged.set(m.id, m));
        return sortMessagesBySequence([...merged.values()]);
      });

      if (activeConversationIdRef.current === conversationId) {
        setLoading(false);
      }

      chatLog('chat_messages_fetched', {
        active_request_id: requestId,
        selected_conversation_id_hash: requestedConversationIdHash,
        requested_conversation_id_hash: requestedConversationIdHash,
        returned_conversation_id_hash: hashId(filtered[0]?.conversation_id),
        messages_returned_count: fetched.length,
        messages_after_filter_count: filtered.length,
        fetched_at: new Date().toISOString()
      });
    } catch (error) {
      console.error('Erro ao buscar mensagens:', error);
      if (activeConversationIdRef.current === conversationId) {
        setLoading(false);
      }
    }
  };

  const handleSendMessage = async () => {
    if (sending) return; // evita envios simultâneos por clique duplo
    if (!newMessage.trim() && !pendingFile && !pendingAudio) return;

    setSendNotice(null);
    setSending(true);
    try {
      let mediaUrl = null;
      let mediaType = null;
      let filename = null;

      // Se tem arquivo ou áudio pendente, fazer upload via URL assinada
      const fileToUpload = pendingAudio || pendingFile;
      if (fileToUpload) {
        // Validação pré-upload: formato/tamanho incompatível avisa antes de enviar
        const precheck = getSendBlockReason(fileToUpload);
        if (precheck) {
          chatLog('media_failure', {
            conversation_id_hash: hashId(conversation.id),
            media_kind: resolveMediaKind(fileToUpload.type, fileToUpload.name),
            media_mime: fileToUpload.type || null,
            media_size_bytes: fileToUpload.size,
            media_failure_reason: precheck.reason
          });
          setSendNotice({ type: 'error', text: precheck.message });
          setSending(false);
          return;
        }

        setUploadProgress(10);

        const uploadKind = resolveMediaKind(fileToUpload.type, fileToUpload.name);
        chatLog('media_upload_started', {
          conversation_id_hash: hashId(conversation.id),
          media_kind: uploadKind,
          media_mime: fileToUpload.type || null,
          media_size_bytes: fileToUpload.size
        });

        // 1. Buscar URL assinada do backend (service_role)
        const uploadResponse = await apiCall('/api/upload-file', {
          method: 'POST',
          body: JSON.stringify({
            fileName: fileToUpload.name,
            fileType: fileToUpload.type,
            conversationId: conversation.id
          })
        });

        if (!uploadResponse.ok) {
          throw new Error('Erro ao obter URL assinada');
        }

        const signedData = await uploadResponse.json();
        setUploadProgress(50);

        // 2. Fazer upload DIRETO para a URL assinada (evita limite do Vercel e RLS)
        const fileUploadResponse = await fetch(signedData.signedUrl, {
          method: 'PUT',
          body: fileToUpload,
          headers: {
            'Content-Type': fileToUpload.type || 'application/octet-stream'
          }
        });

        chatLog('media_upload_status', {
          conversation_id_hash: hashId(conversation.id),
          media_kind: uploadKind,
          upload_status: fileUploadResponse.status
        });

        if (!fileUploadResponse.ok) {
          throw new Error(`Erro no upload: ${fileUploadResponse.statusText}`);
        }

        setUploadProgress(90);

        // 3. Obter URL pública
        const { data: urlData } = supabase.storage
          .from('chat-files')
          .getPublicUrl(signedData.filePath);

        mediaUrl = urlData.publicUrl;
        mediaType = fileToUpload.type;
        filename = fileToUpload.name;
        setUploadProgress(100);
      }

      // Enviar mensagem (só após confirmação do usuário)
      const response = await apiCall('/api/send-message', {
        method: 'POST',
        body: JSON.stringify({
          conversation_id: conversation.id,
          text: newMessage,
          media_url: mediaUrl,
          media_type: mediaType,
          filename: filename
        })
      });

      if (!response.ok) {
        let reason = null;
        let serverError = null;
        try {
          const errData = await response.json();
          reason = errData?.reason || null;
          serverError = errData?.error || null;
        } catch {}
        chatLog('media_failure', {
          conversation_id_hash: hashId(conversation.id),
          media_kind: pendingFile ? resolveMediaKind(pendingFile.type, pendingFile.name) : (pendingAudio ? 'audio' : null),
          media_failure_reason: reason || 'provider_error'
        });
        const friendly = {
          media_too_large: 'Arquivo excede o limite permitido pelo WhatsApp',
          unsupported_video_format: 'Formato de vídeo não suportado (envie MP4)',
          unsupported_audio_format: 'Formato de áudio não suportado',
          send_unconfirmed: 'Não foi possível confirmar o envio. Verifique no WhatsApp/conversa antes de tentar novamente.',
          send_rejected: 'A Meta rejeitou o envio da mídia',
          upload_rejected: 'A Meta rejeitou o arquivo no upload',
          upload_failed: 'Falha de rede ao enviar o arquivo à Meta'
        };
        throw new Error(friendly[reason] || serverError || 'Erro ao enviar mensagem');
      }

      const sendData = await response.json();

      if (sendData.warning === 'persist_failed') {
        setSendNotice({ type: 'warning', text: 'Mensagem enviada, mas não foi gravada no histórico do painel.' });
      }
      if (pendingFilePreview) {
        URL.revokeObjectURL(pendingFilePreview);
      }
      setNewMessage('');
      setPendingFile(null);
      setPendingFilePreview(null);
      setPendingFilePreviewError(false);
      setPendingAudio(null);
      setUploadProgress(0);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      onConversationUpdate();
      fetchMessages(); // Atualiza mensagens imediatamente
    } catch (error) {
      console.error('Erro ao enviar mensagem:', error);
      setSendNotice({ type: 'error', text: error.message || 'Erro ao enviar mensagem' });
    } finally {
      setSending(false);
    }
  };

  const handlePauseBot = async (duration) => {
    try {
      const response = await apiCall('/api/automation-control', {
        method: 'POST',
        body: JSON.stringify({
          conversationId: conversation.id,
          action: 'pause',
          duration
        })
      });

      if (!response.ok) {
        throw new Error(`Erro ao pausar bot: ${response.status}`);
      }

      setMode('human');
      setShowPauseMenu(false);
      onConversationUpdate();
    } catch (error) {
      console.error('Erro ao pausar bot:', error);
      addToast('Erro ao pausar bot', 'error');
    }
  };

  const handleResumeBot = async () => {
    try {
      const response = await apiCall('/api/automation-control', {
        method: 'POST',
        body: JSON.stringify({
          conversationId: conversation.id,
          action: 'resume'
        })
      });

      if (!response.ok) {
        throw new Error(`Erro ao reativar bot: ${response.status}`);
      }

      setMode('bot');
      onConversationUpdate();
    } catch (error) {
      console.error('Erro ao reativar bot:', error);
      addToast('Erro ao reativar bot', 'error');
    }
  };

  const isSpam = conversation?.client_status === 'spam';

  const handleBlockSpam = async () => {
    try {
      const response = await apiCall('/api/automation-control', {
        method: 'POST',
        body: JSON.stringify({
          conversationId: conversation.id,
          action: 'block_spam'
        })
      });

      if (!response.ok) {
        throw new Error(`Erro ao bloquear telemarketing: ${response.status}`);
      }

      setMode('human');
      setShowPauseMenu(false);
      if (onConversationUpdate) onConversationUpdate();
    } catch (error) {
      console.error('Erro ao bloquear telemarketing:', error);
      addToast('Erro ao bloquear telemarketing', 'error');
    }
  };

  const handleUnblockSpam = async () => {
    try {
      const response = await apiCall('/api/automation-control', {
        method: 'POST',
        body: JSON.stringify({
          conversationId: conversation.id,
          action: 'unblock_spam'
        })
      });

      if (!response.ok) {
        throw new Error(`Erro ao desbloquear: ${response.status}`);
      }

      setMode('bot');
      if (onConversationUpdate) onConversationUpdate();
    } catch (error) {
      console.error('Erro ao desbloquear:', error);
      addToast('Erro ao desbloquear', 'error');
    }
  };

  const toggleConfidential = async () => {
    const newValue = !confidential;
    setSavingConfidential(true);
    try {
      await supabase
        .from('conversations')
        .update({ confidential: newValue })
        .eq('id', conversation.id);
      setConfidential(newValue);
      onConversationUpdate();
    } catch (error) {
      console.error('Erro ao alterar sigilo:', error);
      addToast('Erro ao alterar sigilo', 'error');
    } finally {
      setSavingConfidential(false);
    }
  };

  const saveNotes = async () => {
    setSavingNotes(true);
    try {
      await supabase
        .from('conversations')
        .update({ internal_notes: internalNotes })
        .eq('id', conversation.id);
      onConversationUpdate();
    } catch (error) {
      console.error('Erro ao salvar notas:', error);
      addToast('Erro ao salvar notas', 'error');
    } finally {
      setSavingNotes(false);
    }
  };

  const isImageFile = (file) => {
    if (!file) return false;
    if (file.type?.startsWith('image/')) return true;
    const ext = file.name?.split('.').pop()?.toLowerCase();
    return ['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'heif'].includes(ext);
  };

  // Bloqueia o envio antes de qualquer upload quando o arquivo é incompatível
  // com a Meta (formato de vídeo fora de mp4/3gpp ou tamanho acima do limite).
  const getSendBlockReason = (file) => {
    const kind = resolveMediaKind(file?.type, file?.name);
    const mime = (file?.type || '').toLowerCase();
    const ext = getFileExtension(file?.name);
    if (kind === 'video' && normalizeWhatsAppMime('video', mime, file?.name) == null) {
      return {
        reason: 'unsupported_video_format',
        message: 'Este vídeo não está em um formato compatível para envio. Se possível, exporte-o como MP4.'
      };
    }
    const maxBytes = MEDIA_MAX_BYTES[kind];
    if (maxBytes && file?.size > maxBytes) {
      const mb = Math.round(maxBytes / 1024 / 1024);
      return {
        reason: 'media_too_large',
        message: `Este arquivo excede o limite de ${mb} MB permitido pelo WhatsApp para este tipo de mídia.`
      };
    }
    return null;
  };

  const handleFileSelect = (e) => {
    const file = e.target.files ? e.target.files[0] : null;
    if (!file) return;

    const kind = resolveMediaKind(file.type, file.name);
    chatLog('media_file_selected', {
      conversation_id_hash: hashId(conversation.id),
      media_kind: kind,
      media_extension: getFileExtension(file.name) || null,
      media_mime: file.type || null,
      media_size_bytes: file.size,
      is_image: kind === 'image'
    });

    // Substitui a seleção anterior; nenhum envio ocorre aqui
    if (pendingFilePreview) {
      URL.revokeObjectURL(pendingFilePreview);
    }
    setPendingFile(file);
    setPendingFilePreview(URL.createObjectURL(file));
    setPendingFilePreviewError(false);
    chatLog('media_preview_created', {
      conversation_id_hash: hashId(conversation.id),
      media_kind: kind,
      preview_created: true
    });
  };

  const removePendingFile = () => {
    if (pendingFilePreview) {
      URL.revokeObjectURL(pendingFilePreview);
    }
    setPendingFile(null);
    setPendingFilePreview(null);
    setPendingFilePreviewError(false);
    setPendingAudio(null);
    setNewMessage('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleReplaceFile = () => {
    fileInputRef.current?.click();
  };

  const toggleMessageSelection = (msgId) => {
    setSelectedMessages(prev => {
      const newSet = new Set(prev);
      if (newSet.has(msgId)) {
        newSet.delete(msgId);
      } else {
        newSet.add(msgId);
      }
      return newSet;
    });
  };

  const deleteSelectedMessages = () => {
    if (selectedMessages.size === 0) return;
    setConfirmDeleteMsgs(true);
  };

  const doDeleteSelectedMessages = async () => {
    try {
      const { error } = await supabase
        .from('messages')
        .delete()
        .in('id', Array.from(selectedMessages));

      if (error) throw error;

      setMessages(prev => prev.filter(m => !selectedMessages.has(m.id)));
      setSelectedMessages(new Set());
      setSelectionMode(false);
    } catch (err) {
      console.error('[CHAT] Erro ao excluir mensagens:', err);
      addToast('Erro ao excluir mensagens', 'error');
    }
  };

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  const handleScroll = () => {
    if (!scrollContainerRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = scrollContainerRef.current;
    const isNearBottom = scrollHeight - scrollTop - clientHeight < 100;
    setShowScrollButton(!isNearBottom);
  };

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      
      // Usar tipo compatível com WhatsApp
      const mimeType = MediaRecorder.isTypeSupported('audio/mp4') 
        ? 'audio/mp4' 
        : MediaRecorder.isTypeSupported('audio/ogg') 
        ? 'audio/ogg' 
        : 'audio/webm';
      
      const recorder = new MediaRecorder(stream, { mimeType });
      const chunks = [];

      recorder.ondataavailable = (e) => {
        chunks.push(e.data);
      };

      recorder.onstop = async () => {
        const extension = mimeType.split('/')[1];
        const audioBlob = new Blob(chunks, { type: mimeType });
        const audioFile = new File([audioBlob], `audio-${Date.now()}.${extension}`, { type: mimeType });
        
        // Não envia automaticamente, apenas adiciona ao input
        setPendingAudio(audioFile);
        setNewMessage(`Áudio gravado`);
        stream.getTracks().forEach(track => track.stop());
      };

      recorder.start();
      setMediaRecorder(recorder);
      setIsRecording(true);
    } catch (error) {
      console.error('Erro ao iniciar gravação:', error);
      addToast('Erro ao acessar microfone. Verifique as permissões.', 'error');
    }
  };

  const stopRecording = () => {
    if (mediaRecorder && mediaRecorder.state === 'recording') {
      mediaRecorder.stop();
      setIsRecording(false);
      setMediaRecorder(null);
    }
  };

  const visibleMessages = useMemo(() => {
    let lastDate = null;
    return messages
      .filter(msg => !searchTerm || (
        msg.text?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        msg.media_transcript?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        msg.media_summary?.toLowerCase().includes(searchTerm.toLowerCase())
      ))
      .map(msg => {
        const current = new Date(msg.created_at);
        const showDate = !lastDate || !isSameDay(lastDate, current);
        lastDate = current;
        return { ...msg, showDate, date: current };
      });
  }, [messages, searchTerm]);

  useEffect(() => {
    chatLog('chat_rendered', {
      selected_conversation_id_hash: conversation.id ? hashId(conversation.id) : null,
      active_conversation_id_hash: activeConversationIdRef.current ? hashId(activeConversationIdRef.current) : null,
      rendered_message_count: visibleMessages.length
    });
  }, [visibleMessages.length, conversation.id]);

  // Checagem de segurança dos links visíveis (Google Safe Browsing).
  // O endpoint responde configured=false quando não há chave — nesse caso
  // o badge heurístico por domínio já é suficiente.
  const [linkCheckResults, setLinkCheckResults] = useState({});
  const checkedUrlsRef = useRef(new Set());
  useEffect(() => {
    const urls = collectUrlsFromMessages(visibleMessages)
      .filter(u => !checkedUrlsRef.current.has(u));
    if (urls.length === 0) return;
    urls.forEach(u => checkedUrlsRef.current.add(u));
    let cancelled = false;
    apiCall('/api/link-check', {
      method: 'POST',
      body: JSON.stringify({ urls }),
    })
      .then(r => r.json())
      .then(data => {
        if (cancelled || !data?.results) return;
        const flagged = Object.fromEntries(
          Object.entries(data.results).filter(([, v]) => v && v.safe === false)
        );
        if (Object.keys(flagged).length > 0) {
          setLinkCheckResults(prev => ({ ...prev, ...flagged }));
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [visibleMessages]);

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center bg-[#181A1B] text-gray-400">
        <p className="text-gray-400">Carregando mensagens...</p>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col bg-[#181A1B] min-h-0 relative text-gray-100">
      {copyFeedback && (
        <div className="absolute top-4 left-1/2 -translate-x-1/2 z-50 bg-nc-gray-900 text-nc-white text-xs px-3 py-1.5 rounded shadow">
          {copyFeedback}
        </div>
      )}
      {showProfile && (
        <CustomerProfilePanel
          conversation={conversation}
          isOpen={showProfile}
          onClose={() => setShowProfile(false)}
          onConversationUpdate={onConversationUpdate}
        />
      )}
      <div ref={topBarRef} className="flex-shrink-0">
        <div className="bg-[#1B1D1E] border-b border-white/[0.06] p-3 md:p-4">
        <div className="flex justify-between items-start mb-2 md:mb-3 gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              {onBack && (
                <button
                  onClick={onBack}
                  className="md:hidden p-1 -ml-1 text-gray-400 hover:text-gray-100"
                  title="Voltar"
                >
                  <NavIcon name="back" size={18} />
                </button>
              )}
              <h2 className="text-base md:text-xl font-bold text-white truncate">
                {displayClientName(conversation, { formatPhone })}
              </h2>
            </div>
            <p className="text-xs md:text-sm text-gray-400 truncate">{formatPhone(conversation.client_phone)}</p>
          </div>
          <div className="flex items-center gap-1.5 md:gap-2 flex-shrink-0">
            {!isSpam && (
            <>
            <select
              value={funnelStage}
              onChange={handleFunnelStageChange}
              disabled={savingStage}
              title="Etapa do funil de atendimento"
              data-testid="funnel-stage-select"
              className="text-xs font-medium border border-white/[0.10] rounded-full px-2 py-1 md:px-2.5 md:py-1.5 bg-[#1E2022] text-gray-200 max-w-[130px] md:max-w-[180px] cursor-pointer disabled:opacity-50"
            >
              {FUNNEL_STAGES.map(stage => (
                <option key={stage.id} value={stage.id}>{stage.label}</option>
              ))}
              {!FUNNEL_STAGES.some(s => s.id === funnelStage) && (
                <option value={funnelStage}>{funnelStage}</option>
              )}
            </select>
            <button
              onClick={handleOpenFunnel}
              className="nc-btn gap-1.5 text-xs px-2 py-1"
              title="Ver no Funil"
            >
              <NavIcon name="funnel" size={14} /> <span className="hidden sm:inline">Funil</span>
            </button>
            </>
            )}
            <div className={`flex items-center gap-1.5 px-2 py-1 md:px-2.5 md:py-1.5 rounded-full text-xs font-medium border ${
              mode === 'bot'
                ? 'bg-[#1E2022] text-gray-200 border-white/[0.06]'
                : 'bg-[#1E2022] text-gray-200 border-white/[0.06]'
            }`}>
              <span className={`w-1.5 h-1.5 rounded-full ${mode === 'bot' ? 'bg-[var(--office-accent)]' : 'bg-gray-400'}`}></span>
              <span className="hidden sm:inline">{mode === 'bot' ? 'Bot Ativo' : 'Modo Humano'}</span>
              <span className="sm:hidden">{mode === 'bot' ? 'Bot' : 'Humano'}</span>
            </div>
            <div className="relative">
            {mode === 'bot' ? (
              <button
                onClick={() => setShowPauseMenu(!showPauseMenu)}
                className="nc-btn gap-1.5 text-xs px-2 py-1"
                title="Pausar Bot"
                data-testid="pause-bot-btn"
              >
                <NavIcon name="pause" size={14} /> <span className="hidden sm:inline">Pausar</span>
              </button>
            ) : (
              <button
                onClick={handleResumeBot}
                className="nc-btn gap-1.5 text-xs px-2 py-1"
                title="Reativar Bot"
              >
                <NavIcon name="play" size={14} /> <span className="hidden sm:inline">Reativar</span>
              </button>
            )}
            {showPauseMenu && (
              <div className="absolute right-0 top-full mt-1.5 bg-[#1B1D1E] border border-white/[0.06] rounded-xl shadow-2xl p-2 z-40 w-48 text-gray-200" data-testid="pause-menu">
                <button onClick={() => handlePauseBot('15')} className="w-full text-left px-3 py-2 text-sm text-gray-200 hover:bg-[#1E2022] hover:text-white rounded transition flex items-center gap-2"><NavIcon name="clock" size={14} /> 15 minutos</button>
                <button onClick={() => handlePauseBot('30')} className="w-full text-left px-3 py-2 text-sm text-gray-200 hover:bg-[#1E2022] hover:text-white rounded transition flex items-center gap-2"><NavIcon name="clock" size={14} /> 30 minutos</button>
                <button onClick={() => handlePauseBot('60')} className="w-full text-left px-3 py-2 text-sm text-gray-200 hover:bg-[#1E2022] hover:text-white rounded transition flex items-center gap-2"><NavIcon name="clock" size={14} /> 1 hora</button>
                <button onClick={() => handlePauseBot('180')} className="w-full text-left px-3 py-2 text-sm text-gray-200 hover:bg-[#1E2022] hover:text-white rounded transition flex items-center gap-2"><NavIcon name="clock" size={14} /> 3 horas</button>
                <button onClick={() => handlePauseBot('1440')} className="w-full text-left px-3 py-2 text-sm text-gray-200 hover:bg-[#1E2022] hover:text-white rounded transition flex items-center gap-2"><NavIcon name="calendar" size={14} /> 1 dia</button>
                <button onClick={() => handlePauseBot('forever')} className="w-full text-left px-3 py-2 text-sm text-red-400 hover:bg-white/[0.06] rounded transition flex items-center gap-2"><NavIcon name="stop" size={14} /> Pausar sempre</button>
                <button
                  onClick={handleBlockSpam}
                  className="w-full text-left px-3 py-2 text-sm text-red-400 bg-red-500/10 hover:bg-red-500/20 rounded transition font-medium flex items-center gap-1.5"
                  data-testid="block-spam-btn"
                >
                  <NavIcon name="ban" size={14} /> Bloquear Telemarketing
                </button>
              </div>
            )}
            </div>
          </div>
        </div>

        {!isSpam && (
        <div className="relative flex flex-wrap items-center gap-1.5 md:gap-2">
          {/* Desktop: botoes individuais */}
          <div className="hidden md:flex flex-wrap items-center gap-1.5 md:gap-2">
          {!selectionMode ? (
            <button
              onClick={() => setSelectionMode(true)}
              className="nc-btn gap-1.5"
              title="Selecionar mensagens"
            >
              <NavIcon name="check" size={14} /> Selecionar
            </button>
          ) : (
            <>
              <button
                onClick={() => {
                  setSelectionMode(false);
                  setSelectedMessages(new Set());
                }}
                className="nc-btn gap-1.5"
                title="Cancelar seleção"
              >
                <NavIcon name="x" size={14} /> Cancelar
              </button>
              {selectedMessages.size > 0 && (
                <button
                  onClick={deleteSelectedMessages}
                  className="nc-btn bg-red-500/15 text-red-400 border-red-500/30 hover:bg-red-500/25"
                  title="Excluir mensagens selecionadas"
                >
                  <NavIcon name="trash" size={14} /> Excluir ({selectedMessages.size})
                </button>
              )}
            </>
          )}
          
          <button
            onClick={() => setActivePanel(activePanel === 'classification' ? '' : 'classification')}
            className={`nc-btn gap-1.5 ${activePanel === 'classification' ? 'nc-btn-active' : ''}`}
            title="Classificação Jurídica"
          >
            <NavIcon name="cases" size={14} /> Classificar
          </button>
          
          <button
            onClick={() => setActivePanel(activePanel === 'reminders' ? '' : 'reminders')}
            className={`nc-btn gap-1.5 ${activePanel === 'reminders' ? 'nc-btn-active' : ''}`}
            title="Lembretes"
          >
            <NavIcon name="clock" size={14} /> Lembretes
          </button>
          
          <button
            onClick={() => setActivePanel(activePanel === 'documents' ? '' : 'documents')}
            className={`nc-btn gap-1.5 ${activePanel === 'documents' ? 'nc-btn-active' : ''}`}
            title="Gerar Documento"
          >
            <NavIcon name="file" size={14} /> Documentos
          </button>
          
          <button
            onClick={() => setActivePanel(activePanel === 'notes' ? '' : 'notes')}
            className={`nc-btn gap-1.5 ${activePanel === 'notes' ? 'nc-btn-active' : ''}`}
            title="Notas Internas"
          >
            <NavIcon name="note" size={14} /> Notas
          </button>
          
          <button
            onClick={toggleConfidential}
            disabled={savingConfidential}
            className={`nc-btn gap-1.5 ${confidential ? 'nc-btn-active' : ''}`}
            title={confidential ? 'Conversa sigilosa' : 'Marcar como sigilosa'}
          >
            {confidential ? <NavIcon name='lock' size={14} /> : <NavIcon name='unlock' size={14} />} Sigiloso
          </button>

          <button
            onClick={() => setShowProfile(!showProfile)}
            className={`nc-btn gap-1.5 ${showProfile ? 'nc-btn-active' : ''}`}
            title="Perfil do Cliente"
          >
            <NavIcon name="user" size={14} /> Perfil
          </button>

          <button
            onClick={() => setActivePanel(activePanel === 'signatures' ? '' : 'signatures')}
            className={`nc-btn gap-1.5 ${activePanel === 'signatures' ? 'nc-btn-active' : ''}`}
            title="Assinatura Eletrônica"
          >
            <NavIcon name="signature" size={14} /> Assinatura
          </button>
          </div>

          {/* Mobile: menu de acoes agrupado */}
          <div className="md:hidden relative flex items-center gap-1.5">
            {selectionMode ? (
              <>
                <button
                  onClick={() => {
                    setSelectionMode(false);
                    setSelectedMessages(new Set());
                  }}
                  className="nc-btn text-xs px-3 py-1.5"
                  title="Cancelar seleção"
                >
                  <NavIcon name="x" size={14} /> Cancelar
                </button>
                {selectedMessages.size > 0 && (
                  <button
                    onClick={deleteSelectedMessages}
                    className="nc-btn text-xs px-3 py-1.5 bg-red-500/15 text-red-400 border-red-500/30 hover:bg-red-500/25"
                    title="Excluir mensagens selecionadas"
                  >
                    <NavIcon name="trash" size={14} /> Excluir ({selectedMessages.size})
                  </button>
                )}
              </>
            ) : (
              <>
                <button
                  onClick={() => setShowActionsMenu(!showActionsMenu)}
                  className="nc-btn text-xs px-3 py-1.5 flex items-center gap-1.5"
                  title="Ações da conversa"
                  data-testid="mobile-actions-btn"
                >
                  <NavIcon name="bolt" size={14} /> Ações <NavIcon name="chevron-down" size={12} />
                </button>
                {showActionsMenu && (
                  <div
                    data-testid="mobile-actions-menu"
                    className="absolute left-0 top-10 bg-[#1B1D1E] border border-white/[0.06] rounded-xl shadow-2xl p-1.5 z-20 w-56 text-gray-200"
                  >
                    <button
                      onClick={() => { setSelectionMode(true); setShowActionsMenu(false); }}
                      className="w-full text-left px-3 py-2 text-sm text-gray-200 hover:bg-[#1E2022] hover:text-white rounded transition flex items-center gap-2"
                    >
                      <NavIcon name="check" size={14} /> Selecionar mensagens
                    </button>
                    <button
                      onClick={() => { setActivePanel(activePanel === 'classification' ? '' : 'classification'); setShowActionsMenu(false); }}
                      className={`w-full text-left px-3 py-2 text-sm rounded transition flex items-center gap-2 ${activePanel === 'classification' ? 'bg-[#1E2022] font-semibold text-white' : 'text-gray-200 hover:bg-[#1E2022] hover:text-white'}`}
                    >
                      <NavIcon name="cases" size={14} /> Classificar
                    </button>
                    <button
                      onClick={() => { setActivePanel(activePanel === 'reminders' ? '' : 'reminders'); setShowActionsMenu(false); }}
                      className={`w-full text-left px-3 py-2 text-sm rounded transition flex items-center gap-2 ${activePanel === 'reminders' ? 'bg-[#1E2022] font-semibold text-white' : 'text-gray-200 hover:bg-[#1E2022] hover:text-white'}`}
                    >
                      <NavIcon name="clock" size={14} /> Lembretes
                    </button>
                    <button
                      onClick={() => { setActivePanel(activePanel === 'documents' ? '' : 'documents'); setShowActionsMenu(false); }}
                      className={`w-full text-left px-3 py-2 text-sm rounded transition flex items-center gap-2 ${activePanel === 'documents' ? 'bg-[#1E2022] font-semibold text-white' : 'text-gray-200 hover:bg-[#1E2022] hover:text-white'}`}
                    >
                      <NavIcon name="file" size={14} /> Documentos
                    </button>
                    <button
                      onClick={() => { setActivePanel(activePanel === 'notes' ? '' : 'notes'); setShowActionsMenu(false); }}
                      className={`w-full text-left px-3 py-2 text-sm rounded transition flex items-center gap-2 ${activePanel === 'notes' ? 'bg-[#1E2022] font-semibold text-white' : 'text-gray-200 hover:bg-[#1E2022] hover:text-white'}`}
                    >
                      <NavIcon name="note" size={14} /> Notas
                    </button>
                    <button
                      onClick={() => { toggleConfidential(); setShowActionsMenu(false); }}
                      disabled={savingConfidential}
                      className={`w-full text-left px-3 py-2 text-sm rounded transition flex items-center gap-2 ${confidential ? 'bg-[#1E2022] font-semibold text-white' : 'text-gray-200 hover:bg-[#1E2022] hover:text-white'}`}
                    >
                      {confidential ? <NavIcon name='lock' size={14} /> : <NavIcon name='unlock' size={14} />} Sigiloso
                    </button>
                    <button
                      onClick={() => { setShowProfile(!showProfile); setShowActionsMenu(false); }}
                      className={`w-full text-left px-3 py-2 text-sm rounded transition flex items-center gap-2 ${showProfile ? 'bg-[#1E2022] font-semibold text-white' : 'text-gray-200 hover:bg-[#1E2022] hover:text-white'}`}
                    >
                      <NavIcon name="user" size={14} /> Perfil
                    </button>
                    <button
                      onClick={() => { setActivePanel(activePanel === 'signatures' ? '' : 'signatures'); setShowActionsMenu(false); }}
                      className={`w-full text-left px-3 py-2 text-sm rounded transition flex items-center gap-2 ${activePanel === 'signatures' ? 'bg-[#1E2022] font-semibold text-white' : 'text-gray-200 hover:bg-[#1E2022] hover:text-white'}`}
                    >
                      <NavIcon name="signature" size={14} /> Assinatura
                    </button>
                  </div>
                )}
              </>
            )}
          </div>

        </div>
        )}
        
        {/* Busca de mensagens */}
        <div className="mt-3">
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Buscar mensagens..."
            className="nc-input"
          />
        </div>
        </div>

      {isSpam && (
        <div className="bg-red-50 border-b border-red-500/20 p-2.5 px-4 flex items-center justify-between text-xs sm:text-sm text-red-800" data-testid="spam-banner">
          <div className="flex items-center gap-2">
            <NavIcon name="ban" size={15} className="text-red-500 shrink-0" />
            <span><strong>Telemarketing / Spam:</strong> A IA está silenciada permanentemente para este número.</span>
          </div>
          <button
            onClick={handleUnblockSpam}
            className="ml-3 px-2.5 py-1 bg-[#1B1D1E] border border-red-500/30 text-red-700 rounded hover:bg-red-100 transition text-xs whitespace-nowrap font-medium"
            data-testid="unblock-spam-btn"
          >
            <NavIcon name="reply" size={13} /> Desbloquear
          </button>
        </div>
      )}

      {/* Painel de Classificação Jurídica */}
      {activePanel === 'classification' && (
        <div className="nc-panel p-4 max-h-80 overflow-y-auto">
          <LegalClassification
            conversation={conversation}
            onUpdate={onConversationUpdate}
          />
        </div>
      )}

      {/* Painel de Lembretes */}
      {activePanel === 'reminders' && (
        <div className="nc-panel p-4 max-h-80 overflow-y-auto">
          <RemindersPanel conversation={conversation} />
        </div>
      )}

      {/* Painel de Documentos */}
      {activePanel === 'documents' && (
        <div className="nc-panel p-4 max-h-80 overflow-y-auto">
          <DocumentGenerator conversation={conversation} />
        </div>
      )}

      {/* Painel de Notas Internas */}
      {activePanel === 'notes' && (
        <div className="bg-[#1E2022] border-b border-white/[0.06] p-4 max-h-80 overflow-y-auto">
          <h3 className="text-sm font-bold text-white mb-2"><span className="inline-flex items-center gap-1.5"><NavIcon name="note" size={14} /> Notas Internas</span></h3>
          <textarea
            value={internalNotes}
            onChange={(e) => setInternalNotes(e.target.value)}
            placeholder="Anotações internas sobre o cliente/caso..."
            className="nc-input resize-none"
            rows="4"
          />
          <button
            onClick={saveNotes}
            disabled={savingNotes}
            className="mt-2 nc-btn-primary disabled:opacity-50"
          >
            {savingNotes ? 'Salvando...' : 'Salvar notas'}
          </button>
        </div>
      )}

      {/* Painel de Assinatura Eletrônica */}
      {activePanel === 'signatures' && (
        <div className="nc-panel p-4 max-h-80 overflow-y-auto">
          <FeatureGate feature="signatures" title="Assinatura Eletrônica" requiredPlan="Profissional">
            <SignaturePanel conversationId={conversation?.id} />
          </FeatureGate>
        </div>
      )}

      {/* Banner de Sugestão de Caso */}
      {userRole && !isSpam && (
        <div className="px-4 pt-2">
          <CaseSuggestionBanner
            conversation={conversation}
            activeCase={activeCase}
            userRole={userRole}
            onCreateCase={() => setShowCaseCreationModal(true)}
            onLinkCase={() => setShowCaseLinkModal(true)}
            onOpenCase={handleOpenCase}
          />
        </div>
      )}
      </div>

      <div
        ref={scrollContainerRef}
        onScroll={() => {
          if (!scrollContainerRef.current) return;
          const { scrollTop, scrollHeight, clientHeight } = scrollContainerRef.current;
          isAtBottomRef.current = scrollHeight - scrollTop - clientHeight < 80;
          handleScroll();
        }}
        className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4 relative"
      >
        {visibleMessages.map((msg) => (
          <div
            key={msg.id}
            className="flex flex-col"
          >
            {msg.showDate && (
              <div className="flex justify-center my-2">
                <span className="text-xs px-3 py-1 rounded-full bg-[#1E2022] text-gray-300 border border-white/[0.06]">
                  {formatDateLabel(msg.date)}
                </span>
              </div>
            )}
            <div
              className={`flex items-start gap-2 ${
                msg.direction === 'inbound' ? 'justify-start' : 'justify-end'
              }`}
            >
            {selectionMode && (
              <input
                type="checkbox"
                checked={selectedMessages.has(msg.id)}
                onChange={() => toggleMessageSelection(msg.id)}
                className="mt-2 w-4 h-4 cursor-pointer"
              />
            )}
            <div
              className={`max-w-md px-4 py-2.5 rounded-2xl shadow-sm ${
                msg.direction === 'inbound'
                  ? 'bg-[#1E2022] text-gray-100 border border-white/[0.06]'
                  : msg.sender_type === 'bot'
                  ? 'bg-[#1E2022] text-gray-100 border border-white/[0.10] border-l-[3px] border-l-[var(--office-accent)]'
                  : 'bg-[var(--office-accent-soft)] text-gray-100 border border-[var(--office-accent-border)] border-l-[3px] border-l-[var(--office-accent)]'
              }`}
            >
              {/* Se for áudio sem media_url */}
              {!msg.media_url && (msg.content_type === 'audio' || msg.media_type?.startsWith('audio/')) && (
                <div className="mb-2 p-2 bg-white/[0.04] border border-white/[0.10] rounded text-xs text-gray-300 flex items-center gap-1.5">
                  <NavIcon name="warning" size={14} className="shrink-0" />
                  <span>Áudio não disponível para reprodução</span>
                </div>
              )}

              {/* Renderizar mídia se existir */}
              {msg.media_url && (
                <div className="mb-2">
                  {msg.content_type === 'image' || msg.media_type?.startsWith('image/') || msg.media_url?.toLowerCase().match(/\.(jpg|jpeg|png|webp|gif)(\?.*)?$/) ? (
                    <img
                      src={msg.media_url}
                      alt="Imagem"
                      className="max-w-40 max-h-40 object-cover rounded cursor-pointer hover:opacity-90 border border-white/[0.06]"
                      onClick={() => setExpandedMedia(msg.media_url)}
                    />
                  ) : msg.content_type === 'audio' || msg.media_type?.startsWith('audio/') ? (
                    msg.status === 'failed' || msg.media_status === 'failed' ? (
                      <div className="p-2 bg-red-500/10 border border-red-500/30 rounded text-xs text-red-400">
                        <span className="inline-flex items-center gap-1"><NavIcon name="warning" size={13} /> Áudio não disponível (falha no envio/download)</span>
                      </div>
                    ) : (
                      <div className="w-full min-w-[240px]">
                        <audio 
                          controls 
                          className="w-full h-10 rounded" 
                          src={msg.media_url}
                          preload="metadata"
                        >
                          Seu navegador não suporta áudio.
                        </audio>
                        <div className="flex items-center justify-end mt-1">
                          <a
                            href={msg.media_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            download
                            className="text-[11px] text-gray-400 hover:text-[var(--office-accent-fg)] transition inline-flex items-center gap-1"
                          >
                            <NavIcon name="download" size={11} /> Baixar áudio
                          </a>
                        </div>
                      </div>
                    )
                  ) : msg.content_type === 'video' || msg.media_type?.startsWith('video/') ? (
                    msg.status === 'failed' || msg.media_status === 'failed' ? (
                      <div className="p-2 bg-red-500/10 border border-red-500/30 rounded text-xs text-red-400">
                        <span className="inline-flex items-center gap-1"><NavIcon name="warning" size={13} /> Vídeo não disponível (falha no processamento)</span>
                      </div>
                    ) : (
                      <div className="w-full">
                        <video
                          controls
                          preload="metadata"
                          className="max-w-60 max-h-40 rounded border border-white/[0.06] bg-black"
                          src={msg.media_url}
                          onError={(e) => {
                            console.warn('[CHAT] Erro ao carregar vídeo');
                            e.target.style.display = 'none';
                            e.target.parentElement.innerHTML = '<div class="p-2 bg-white/5 border border-white/10 rounded text-xs text-gray-300">Prévia de vídeo indisponível</div>';
                          }}
                        />
                        <a
                          href={msg.media_url}
                          download
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-gray-100 hover:text-[var(--office-accent-fg)] hover:underline transition mt-1"
                        >
                          <NavIcon name="download" size={11} /> Baixar vídeo
                        </a>
                      </div>
                    )
                  ) : msg.content_type === 'document' || msg.media_type === 'application/pdf' || msg.media_url?.toLowerCase().match(/\.pdf(\?.*)?$/) ? (
                    <div className="w-full rounded border border-white/[0.06] overflow-hidden bg-[#181A1B] p-2">
                      {msg.text && (
                        <p className="text-sm font-medium text-gray-100 mb-2 truncate" title={msg.text}>
                          <NavIcon name="file" size={13} className="inline-block mr-1 -mt-0.5" /> {msg.text}
                        </p>
                      )}
                      <object
                        data={msg.media_url}
                        type="application/pdf"
                        className="w-full h-40 rounded bg-[#1B1D1E]"
                      >
                        <p className="text-xs text-gray-100 p-2">Pré-visualização indisponível.</p>
                      </object>
                      <div className="flex items-center gap-3 mt-2">
                        <button
                          onClick={() => setExpandedMedia(msg.media_url)}
                          className="inline-flex items-center gap-1 text-sm text-gray-100 hover:text-[var(--office-accent-fg)] transition"
                        >
                          <NavIcon name="eye" size={13} /> Ver
                        </button>
                        <a
                          href={msg.media_url}
                          download
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-sm text-gray-100 hover:text-[var(--office-accent-fg)] hover:underline transition"
                        >
                          <NavIcon name="download" size={13} /> Baixar
                        </a>
                      </div>
                    </div>
                  ) : (
                    <a
                      href={msg.media_url}
                      download
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-2 text-gray-100 hover:text-[var(--office-accent-fg)] hover:underline transition"
                    >
                      <NavIcon name="paperclip" size={13} /> {msg.text || 'Baixar arquivo'}
                    </a>
                  )}
                </div>
              )}
              
              {msg.text && msg.content_type !== 'document' && !(msg.content_type === 'image' && (msg.text.startsWith('[') || msg.text === 'Imagem enviada')) && !(msg.content_type === 'audio' && msg.media_url && (msg.text === '[Áudio enviado]' || msg.text?.startsWith('[Áudio/vídeo enviado'))) && (
                <LinkifiedText text={msg.text} checkResults={linkCheckResults} className="text-sm text-gray-100 leading-relaxed whitespace-pre-wrap" />
              )}

              {/* Status e resumo de mídia (apenas para mídias recebidas) */}
              {(msg.direction === 'inbound') && (msg.content_type === 'audio' || msg.content_type === 'video' || msg.content_type === 'image' || msg.content_type === 'document') && (
                <div className="mt-2 pt-2 border-t border-white/[0.04]">
                  {msg.media_url && (msg.media_status === 'pending' || msg.media_status === 'processing') && (
                    <span className="text-xs text-gray-400 flex items-center gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-gray-400 animate-pulse"></span>
                      Processando {msg.content_type === 'audio' ? 'áudio' : msg.content_type === 'video' ? 'vídeo' : 'mídia'}...
                    </span>
                  )}
                  {msg.media_status === 'failed' && (
                    <span className="text-xs text-red-500 flex items-center gap-1">
                      <NavIcon name="x" size={12} /> Falha no processamento
                    </span>
                  )}
                  {msg.media_status === 'needs_review' && (
                    <span className="text-xs text-[var(--office-accent-fg)] flex items-center gap-1">
                      <NavIcon name="warning" size={12} /> Revisão necessária — resposta não pôde ser associada com segurança
                    </span>
                  )}
                  {msg.media_status === 'processed' && msg.media_summary && (
                    <p className="text-xs text-gray-400 bg-white/[0.04] p-1.5 rounded mt-1">
                      <NavIcon name="note" size={11} className="inline-block mr-1" /> {msg.media_summary}
                    </p>
                  )}
                  {msg.media_status === 'processed' && msg.media_transcript && (
                    <button
                      onClick={() => setExpandedTranscript(expandedTranscript === msg.id ? null : msg.id)}
                      className="text-xs text-[var(--office-accent-fg)] hover:brightness-110 font-medium mt-1 transition"
                    >
                      {expandedTranscript === msg.id ? 'Ocultar transcrição' : 'Ver transcrição'}
                    </button>
                  )}
                  {expandedTranscript === msg.id && msg.media_transcript && (
                    <div className="mt-1.5 p-2 bg-[#1E2022] rounded text-xs text-gray-100 max-h-48 overflow-y-auto">
                      {msg.media_transcript}
                    </div>
                  )}
                </div>
              )}
              
              <div className="flex items-center justify-between mt-1.5 gap-2">
                <div className="flex items-center gap-1.5">
                  <p className="text-xs text-gray-400">
                    {new Date(msg.created_at).toLocaleTimeString('pt-BR')}
                  </p>
                  {msg.direction === 'outbound' && (
                    <span
                      className={`text-[10px] font-medium flex items-center gap-0.5 ${
                        msg.status === 'failed'
                          ? 'text-red-600'
                          : msg.status === 'read'
                          ? 'text-[var(--office-accent-fg)]'
                          : msg.status === 'delivered'
                          ? 'text-gray-300'
                          : 'text-gray-400'
                      }`}
                      title={
                        msg.status === 'failed'
                          ? `Falha na entrega: ${msg.error_info?.title || 'Erro desconhecido'} - ${msg.error_info?.message || ''}`
                          : msg.status === 'not_sent'
                          ? 'O envio não chegou a ser tentado. Revisão manual necessária.'
                          : msg.status === 'read'
                          ? 'Mensagem lida'
                          : msg.status === 'delivered'
                          ? 'Mensagem entregue'
                          : msg.wa_message_id
                          ? 'Mensagem enviada para o WhatsApp'
                          : 'Enviando mensagem...'
                      }
                    >
                      {msg.status === 'failed' && <span className="inline-flex items-center gap-1"><NavIcon name="x" size={11} /> Não entregue</span>}
                      {msg.status === 'not_sent' && <span className="inline-flex items-center gap-1"><NavIcon name="ban" size={11} /> Não enviado — revisão necessária</span>}
                      {msg.status === 'read' && <span className="inline-flex items-center gap-1"><NavIcon name="check-double" size={13} strokeWidth={2.4} /> Lida</span>}
                      {msg.status === 'delivered' && <span className="inline-flex items-center gap-1"><NavIcon name="check-double" size={13} /> Entregue</span>}
                      {msg.status === 'sent' && <span className="inline-flex items-center gap-1"><NavIcon name="check" size={11} /> Enviado</span>}
                      {msg.status === 'pending' && <span className="inline-flex items-center gap-1"><NavIcon name="hourglass" size={11} /> Enviando...</span>}
                      {msg.status === 'unconfirmed' && <span className="inline-flex items-center gap-1"><NavIcon name="warning" size={11} /> Confirmação pendente</span>}
                      {!msg.status && msg.wa_message_id && <span className="inline-flex items-center gap-1"><NavIcon name="check" size={11} /> Enviado</span>}
                      {!msg.status && !msg.wa_message_id && <span className="inline-flex items-center gap-1"><NavIcon name="hourglass" size={11} /> Enviando...</span>}
                    </span>
                  )}
                </div>
                <div className="flex gap-1">
                  {msg.text && (
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(msg.text);
                        setCopyFeedback('Mensagem copiada.');
                      }}
                      className="text-xs text-gray-400 hover:text-gray-100 transition"
                      title="Copiar mensagem"
                    >
                      <NavIcon name="copy" size={13} />
                    </button>
                  )}
                  {msg.media_url && (
                    <a 
                      href={msg.media_url} 
                      download 
                      className="text-xs text-gray-400 hover:text-gray-100 transition"
                      title="Baixar"
                    >
                      <NavIcon name="download" size={13} />
                    </a>
                  )}
                </div>
              </div>
              
              {msg.sender_type === 'bot' && (
                <p className="text-[10px] font-semibold uppercase tracking-wide mt-1.5 text-gray-400"><NavIcon name="ai_assistant" size={11} className="inline-block mr-1 -mt-0.5" /> Bot</p>
              )}
              {msg.sender_type === 'human' && (
                <p className="text-[10px] font-semibold uppercase tracking-wide mt-1.5 text-gray-400"><NavIcon name="user" size={11} className="inline-block mr-1 -mt-0.5" /> Você</p>
              )}
            </div>
            </div>
          </div>
        ))}
        <div ref={messagesEndRef} />

        {/* Botão flutuante: Ir ao final (sticky dentro do scroll, nunca sobrepõe o composer) */}
        {showScrollButton && (
          <div className="sticky bottom-2 z-10 -my-2 flex justify-end pointer-events-none">
            <button
              onClick={scrollToBottom}
              className="pointer-events-auto w-10 h-10 bg-[#1B1D1E]/90 backdrop-blur-sm text-gray-400 border border-white/[0.06] rounded-full shadow-sm hover:bg-[#1B1D1E] hover:text-gray-100 transition flex items-center justify-center"
              title="Ir ao final"
            >
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5">
                <polyline points="6 9 12 15 18 9"></polyline>
              </svg>
            </button>
          </div>
        )}

      </div>

      {/* Overlay de mídia expandida */}
      {expandedMedia && (
        <div
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/90 p-4"
          onClick={() => setExpandedMedia(null)}
        >
          <div
            className="relative w-full max-w-6xl h-[90vh] flex items-center justify-center"
            onClick={(e) => e.stopPropagation()}
          >
            {expandedMedia.toLowerCase().match(/\.pdf(\?.*)?$/) ? (
              <object
                data={expandedMedia}
                type="application/pdf"
                className="w-full h-full rounded bg-[#1B1D1E] shadow-lg"
              >
                <p className="text-white p-4">Não foi possível exibir o PDF.</p>
              </object>
            ) : (
              <img
                src={expandedMedia}
                alt="Mídia expandida"
                className="max-w-full max-h-full rounded shadow-lg object-contain"
              />
            )}
          </div>
          <div className="absolute top-4 right-4 flex items-center gap-2">
            {expandedMedia.toLowerCase().match(/\.pdf(\?.*)?$/) && (
              <a
                href={expandedMedia}
                download
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-sm text-nc-black bg-gray-200 hover:bg-gray-300 px-3 py-1.5 rounded"
                onClick={(e) => e.stopPropagation()}
              >
                <NavIcon name="download" size={13} /> Baixar
              </a>
            )}
            <button
              onClick={() => setExpandedMedia(null)}
              className="text-white text-2xl hover:text-[var(--office-accent-fg)] p-1"
              title="Fechar"
            >
              <NavIcon name="x" size={22} />
            </button>
          </div>
        </div>
      )}

      <div className="bg-[#1B1D1E] border-t border-white/[0.06] p-4">
        <div className="relative">
          {showEmojiPicker && (
            <div className="absolute bottom-16 left-0 bg-[#1B1D1E] border border-white/[0.06] rounded-nc shadow-card p-3 z-10 max-h-80 overflow-y-auto w-96">
              <div className="grid grid-cols-8 gap-1">
                {emojis.map((emoji, idx) => (
                  <button
                    key={idx}
                    onClick={() => {
                      setNewMessage(newMessage + emoji);
                      setShowEmojiPicker(false);
                    }}
                    className="text-2xl hover:bg-[#1E2022] p-2 rounded transition"
                    title={emoji}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            </div>
          )}
          
          {/* Aviso persistente: plano sem WhatsApp ou Meta não conectada */}
          {channelStatus && channelStatus.can_send === false && (
            <div className="mb-2 mr-12 sm:mr-14 flex items-start sm:items-center justify-between gap-2 rounded-nc border nc-notice-amber px-3 py-2 text-xs" data-testid="channel-notice">
              <span className="leading-snug">
                {!channelStatus.whatsapp_plan
                  ? 'Envio via WhatsApp disponível a partir do plano Profissional.'
                  : 'Conecte o WhatsApp (Meta) em Configurações → Assistente IA para enviar mensagens por aqui.'}
              </span>
              {!channelStatus.whatsapp_plan && userRole === 'admin' && (
                <button
                  onClick={() => window.dispatchEvent(new CustomEvent('nc:open-subscription'))}
                  className="flex-shrink-0 font-semibold nc-notice-action underline underline-offset-2 transition"
                >
                  Ver planos
                </button>
              )}
            </div>
          )}

          {/* Aviso de erro/aviso do último envio */}
          {sendNotice && (
            <div
              role="alert"
              data-testid="send-notice"
              className={`mb-2 mr-12 sm:mr-14 flex items-start justify-between gap-2 rounded-nc border px-3 py-2 text-xs ${
                sendNotice.type === 'warning'
                  ? 'nc-notice-amber'
                  : 'nc-notice-red'
              }`}
            >
              <span className="leading-snug">{sendNotice.text}</span>
              <button
                onClick={() => setSendNotice(null)}
                className="flex-shrink-0 opacity-70 hover:opacity-100 transition"
                title="Fechar aviso"
              >
                <NavIcon name="x" size={14} />
              </button>
            </div>
          )}

          {/* Preview de arquivo pendente */}
          {(pendingFile || pendingAudio) && (
            <div className="mb-2 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 bg-white/[0.04] border border-white/[0.10] rounded-nc p-2">
              <div className="flex items-center gap-2 min-w-0 w-full">
                {(() => {
                  const previewFile = pendingFile || pendingAudio;
                  const previewKind = resolveMediaKind(previewFile?.type, previewFile?.name);
                  if (previewFile && pendingFilePreview && previewKind === 'image' && !pendingFilePreviewError) {
                    return (
                      <img
                        src={pendingFilePreview}
                        alt="Prévia"
                        onError={() => setPendingFilePreviewError(true)}
                        className="max-h-32 max-w-full w-full rounded border border-white/[0.06] object-contain"
                      />
                    );
                  }
                  if (previewFile && pendingFilePreview && previewKind === 'video' && !pendingFilePreviewError) {
                    return (
                      <video
                        src={pendingFilePreview}
                        controls
                        preload="metadata"
                        onError={() => setPendingFilePreviewError(true)}
                        className="max-h-40 max-w-full w-full rounded border border-white/[0.06] bg-black"
                      />
                    );
                  }
                  const kindLabel = {
                    image: 'Imagem selecionada',
                    video: 'Vídeo selecionado'
                  }[previewKind];
                  const sizeLabel = previewFile?.size ? ` (${(previewFile.size / 1024 / 1024).toFixed(1)} MB)` : '';
                  return (
                    <span className="text-sm text-gray-100 truncate">
                      {pendingAudio ? 'Áudio gravado' : `${previewFile?.name || kindLabel || 'Arquivo selecionado'}${sizeLabel}`}
                    </span>
                  );
                })()}
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                <button
                  onClick={handleReplaceFile}
                  className="text-gray-400 hover:text-[var(--office-accent-fg)] transition"
                  title="Substituir"
                >
                  <NavIcon name="refresh" size={15} />
                </button>
                <button
                  onClick={removePendingFile}
                  className="text-gray-400 hover:text-red-600 transition"
                  title="Remover"
                >
                  <NavIcon name="x" size={15} />
                </button>
              </div>
            </div>
          )}

          <div className="flex gap-2 items-end bg-[#1E2022] rounded-xl p-2.5 border border-white/[0.10] focus-within:border-[var(--office-accent-border)] transition-all text-gray-100">
            {/* Desktop: botoes individuais */}
            <div className="hidden sm:flex gap-1 items-end">
            <button
              onClick={() => setShowEmojiPicker(!showEmojiPicker)}
              className="p-2 text-gray-400 hover:text-[var(--office-accent-fg)] hover:bg-white/[0.08] rounded-nc transition"
              title="Emojis"
            >
              <NavIcon name="smile" size={18} />
            </button>
            </div>

            {/* Input de arquivo (montado sempre, acionado por ref no mobile) */}
            <label
              htmlFor="chat-file-input"
              onClick={() => chatLog('media_select_started', { conversation_id_hash: hashId(conversation.id) })}
              className="hidden sm:flex p-2 text-gray-400 hover:text-[var(--office-accent-fg)] hover:bg-white/[0.08] rounded-nc transition cursor-pointer"
              title="Enviar arquivo"
            >
              <NavIcon name="paperclip" size={18} />
              <input
                id="chat-file-input"
                ref={fileInputRef}
                type="file"
                className="hidden"
                accept="image/*,video/*,audio/*,application/pdf,.doc,.docx,.txt,.mp3,.mp4,.mpeg,.3gp,.webm,.ogg"
                onChange={handleFileSelect}
              />
            </label>

            {/* Desktop: botao de audio */}
            <div className="hidden sm:flex">
            <button
              className={`p-2 rounded-nc transition ${
                isRecording
                  ? 'bg-red-500 text-white'
                  : 'text-gray-400 hover:text-[var(--office-accent-fg)] hover:bg-white/[0.08]'
              }`}
              title={isRecording ? 'Parar gravação' : 'Gravar áudio'}
              onClick={isRecording ? stopRecording : startRecording}
              disabled={sending}
            >
              {isRecording ? <NavIcon name="stop" size={16} /> : <NavIcon name="mic" size={18} />}
            </button>
            </div>

            {/* Mobile: botao + estilo WhatsApp */}
            <div className="sm:hidden relative flex items-end">
              {isRecording ? (
                <button
                  className="p-2 rounded-nc bg-red-500 text-white animate-pulse"
                  title="Parar gravação"
                  onClick={stopRecording}
                  disabled={sending}
                >
                  <NavIcon name="stop" size={16} />
                </button>
              ) : (
                <>
                  <button
                    onClick={() => setShowAttachMenu(!showAttachMenu)}
                    className="p-2 text-gray-400 hover:text-[var(--office-accent-fg)] hover:bg-white/[0.08] rounded-nc transition"
                    title="Anexar ou gravar"
                    data-testid="mobile-attach-btn"
                  >
                    <NavIcon name="plus" size={18} />
                  </button>
                  {showAttachMenu && (
                    <div
                      data-testid="mobile-attach-menu"
                      className="absolute bottom-12 left-0 bg-[#1B1D1E] border border-white/[0.06] rounded-nc shadow-card p-1.5 z-20 w-44"
                    >
                      <button
                        onClick={() => { setShowAttachMenu(false); setShowEmojiPicker(true); }}
                        className="w-full text-left px-3 py-2 text-sm text-gray-200 hover:bg-[#1E2022] hover:text-white rounded transition flex items-center gap-2"
                      >
<span className="inline-flex items-center gap-2"><NavIcon name="smile" size={14} /> Emojis</span>
                      </button>
                      <button
                        onClick={() => {
                          setShowAttachMenu(false);
                          chatLog('media_select_started', { conversation_id_hash: hashId(conversation.id) });
                          fileInputRef.current?.click();
                        }}
                        className="w-full text-left px-3 py-2 text-sm text-gray-200 hover:bg-[#1E2022] hover:text-white rounded transition flex items-center gap-2"
                      >
<span className="inline-flex items-center gap-2"><NavIcon name="paperclip" size={14} /> Arquivo</span>
                      </button>
                      <button
                        onClick={() => { setShowAttachMenu(false); startRecording(); }}
                        disabled={sending}
                        className="w-full text-left px-3 py-2 text-sm text-gray-200 hover:bg-[#1E2022] hover:text-white rounded transition disabled:opacity-50"
                      >
<span className="inline-flex items-center gap-2"><NavIcon name="mic" size={14} /> Áudio</span>
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>

            <textarea
              value={newMessage}
              onChange={(e) => setNewMessage(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  e.stopPropagation();
                  handleSendMessage();
                }
              }}
              placeholder="Digite sua resposta... (Shift+Enter para quebrar linha)"
              className="flex-1 bg-transparent text-gray-100 placeholder-gray-500 resize-none min-h-[40px] max-h-32 outline-none px-1"
              rows="1"
              disabled={sending}
              style={{ height: 'auto' }}
              onInput={(e) => {
                e.target.style.height = 'auto';
                e.target.style.height = e.target.scrollHeight + 'px';
              }}
            />
            <div className="flex flex-col gap-1 justify-end">
              <button
                onClick={handleSendMessage}
                disabled={sending || (!newMessage.trim() && !pendingFile && !pendingAudio)}
                className="nc-btn-primary h-[40px] disabled:opacity-50"
              >
                {sending
                  ? 'Enviando...'
                  : pendingFile
                    ? ({
                        image: 'Enviar imagem',
                        video: 'Enviar vídeo',
                        audio: 'Enviar áudio',
                        document: 'Enviar arquivo'
                      }[resolveMediaKind(pendingFile.type, pendingFile.name)] || 'Enviar arquivo')
                    : pendingAudio
                      ? 'Enviar áudio'
                      : 'Enviar'}
              </button>
              {newMessage && (
                <span className="text-xs text-gray-400 text-center">
                  {newMessage.length} caracteres
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Modais de Caso */}
      <CaseCreationModal
        isOpen={showCaseCreationModal}
        onClose={() => setShowCaseCreationModal(false)}
        conversation={conversation}
        onSuccess={handleCaseCreated}
      />

      <CaseLinkModal
        isOpen={showCaseLinkModal}
        onClose={() => setShowCaseLinkModal(false)}
        conversationId={conversation?.id}
        onSuccess={handleCaseLinked}
      />

      <ConfirmModal
        isOpen={confirmDeleteMsgs}
        title="Excluir mensagens"
        confirmText="Excluir"
        onCancel={() => setConfirmDeleteMsgs(false)}
        onConfirm={() => { setConfirmDeleteMsgs(false); doDeleteSelectedMessages(); }}
      >
        <p>Deseja excluir <strong>{selectedMessages.size}</strong> mensagem(ns) selecionada(s)? Esta ação não pode ser desfeita.</p>
      </ConfirmModal>
    </div>
  );
}
