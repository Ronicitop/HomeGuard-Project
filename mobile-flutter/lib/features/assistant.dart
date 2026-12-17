import 'package:flutter/material.dart';
import 'package:flutter_tts/flutter_tts.dart';
import 'package:speech_to_text/speech_to_text.dart';
import '../core/api.dart';
import '../core/domain.dart';
import '../core/session.dart';
import '../ui/shared.dart';

class _ChatMessage {
  final String role;
  final String content;
  final String? provider;
  final List<String> tools;

  const _ChatMessage({
    required this.role,
    required this.content,
    this.provider,
    this.tools = const [],
  });
}

class AssistantScreen extends StatefulWidget {
  const AssistantScreen({super.key});

  @override
  State<AssistantScreen> createState() => _AssistantScreenState();
}

class _AssistantScreenState extends State<AssistantScreen> {
  final TextEditingController _controller = TextEditingController();
  final ScrollController _scrollController = ScrollController();
  final SpeechToText _speech = SpeechToText();
  final FlutterTts _tts = FlutterTts();

  final List<_ChatMessage> _messages = [
    const _ChatMessage(
      role: 'assistant',
      content:
          'Hola, soy HomeGuard AI. Puedo consultar el estado de tu hogar, revisar eventos o ejecutar acciones según tu rol.',
    ),
  ];

  bool _sending = false;
  bool _speechReady = false;
  bool _listening = false;
  bool _autoSpeak = true;
  bool _speaking = false;
  String? _error;

  static const List<String> _quickPrompts = [
    '¿Cuál es el estado actual de mi hogar?',
    'Muéstrame los últimos eventos registrados',
    'Activa el modo ausencia (AWAY)',
    'Desarma el sistema de seguridad',
  ];

  @override
  void initState() {
    super.initState();
    _initVoice();
  }

  Future<void> _initVoice() async {
    try {
      await _tts.setLanguage('es-ES');
      await _tts.setSpeechRate(0.95);
      _tts.setStartHandler(() {
        if (mounted) setState(() => _speaking = true);
      });
      _tts.setCompletionHandler(() {
        if (mounted) setState(() => _speaking = false);
      });
      _tts.setCancelHandler(() {
        if (mounted) setState(() => _speaking = false);
      });
      _tts.setErrorHandler((_) {
        if (mounted) setState(() => _speaking = false);
      });
    } catch (_) {}

    try {
      final available = await _speech.initialize(
        onStatus: (status) {
          if (!mounted) return;
          if (status == 'done' || status == 'notListening') {
            setState(() => _listening = false);
          }
        },
        onError: (_) {
          if (!mounted) return;
          setState(() {
            _listening = false;
            _error =
                'No se pudo iniciar el dictado por voz. Verifica el permiso del micrófono.';
          });
        },
      );
      if (mounted) {
        setState(() => _speechReady = available);
      }
    } catch (_) {
      if (mounted) {
        setState(() => _speechReady = false);
      }
    }
  }

  String _cleanForSpeech(String raw) {
    return raw
        .replaceAll(RegExp(r'\*\*|\*|`|#'), '')
        .replaceAll('•', '. ')
        .replaceAll(RegExp(r'\s+'), ' ')
        .trim();
  }

  Future<void> _speak(String text) async {
    final cleaned = _cleanForSpeech(text);
    if (cleaned.isEmpty) return;
    try {
      await _tts.stop();
      await _tts.speak(cleaned);
    } catch (_) {}
  }

  Future<void> _stopSpeaking() async {
    try {
      await _tts.stop();
    } catch (_) {}
    if (mounted) {
      setState(() => _speaking = false);
    }
  }

  Future<void> _toggleListening() async {
    if (_sending) return;
    if (_listening) {
      await _speech.stop();
      if (mounted) setState(() => _listening = false);
      return;
    }

    await _stopSpeaking();
    setState(() => _error = null);

    if (!_speechReady) {
      await _initVoice();
    }
    if (!_speechReady) {
      if (mounted) {
        setState(
          () => _error =
              'El reconocimiento de voz no está disponible en este dispositivo.',
        );
      }
      return;
    }

    setState(() => _listening = true);
    await _speech.listen(
      listenOptions: SpeechListenOptions(localeId: 'es-ES'),
      onResult: (result) {
        if (!mounted) return;
        setState(() {
          _controller.text = result.recognizedWords;
          _controller.selection = TextSelection.fromPosition(
            TextPosition(offset: _controller.text.length),
          );
        });
        if (result.finalResult && result.recognizedWords.trim().isNotEmpty) {
          setState(() => _listening = false);
          _send(result.recognizedWords);
        }
      },
    );
  }

  @override
  void dispose() {
    _speech.cancel();
    _tts.stop();
    _controller.dispose();
    _scrollController.dispose();
    super.dispose();
  }

  Future<void> _send(String rawText) async {
    final text = rawText.trim();
    if (text.isEmpty || _sending) return;

    final session = AppScope.of(context);
    if (_listening) {
      await _speech.stop();
      if (mounted) setState(() => _listening = false);
    }
    await _stopSpeaking();
    final historyPayload = _messages
        .map((m) => {'role': m.role, 'content': m.content})
        .toList();

    setState(() {
      _error = null;
      _sending = true;
      _messages.add(_ChatMessage(role: 'user', content: text));
      _controller.clear();
    });
    _scrollToBottom();

    try {
      final response = obj(
        await session.api.post('assistant/chat', {
          'message': text,
          'history': historyPayload.length > 10
              ? historyPayload.sublist(historyPayload.length - 10)
              : historyPayload,
        }),
      );

      final rawTools = response['tools_executed'];
      final toolNames = <String>[];
      if (rawTools is List) {
        for (final item in rawTools) {
          final map = obj(item);
          final name = txt(map['name'], '').trim();
          if (name.isNotEmpty) toolNames.add(name);
        }
      }

      final replyText = txt(
        response['reply'],
        'No se recibió respuesta del asistente.',
      );

      if (!mounted) return;
      setState(() {
        _messages.add(
          _ChatMessage(
            role: 'assistant',
            content: replyText,
            provider: txt(response['provider'], '').isEmpty
                ? null
                : txt(response['provider'], ''),
            tools: toolNames,
          ),
        );
      });

      if (toolNames.isNotEmpty) {
        session.invalidate();
      }

      if (_autoSpeak) {
        await _speak(replyText);
      }
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => _error = e.message);
    } catch (_) {
      if (!mounted) return;
      setState(() => _error = 'No se pudo consultar al Asistente IA.');
    } finally {
      if (mounted) {
        setState(() => _sending = false);
        _scrollToBottom();
      }
    }
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scrollController.hasClients) {
        _scrollController.animateTo(
          _scrollController.position.maxScrollExtent + 120,
          duration: const Duration(milliseconds: 220),
          curve: Curves.easeOut,
        );
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 10, 16, 0),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Expanded(
                child: Text(
                  _listening ? 'Escuchando...' : 'Voz del asistente',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: theme.textTheme.bodySmall,
                ),
              ),
              const SizedBox(width: 8),
              Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (_speaking)
                    TextButton.icon(
                      onPressed: _stopSpeaking,
                      icon: const Icon(Icons.stop_circle_outlined, size: 18),
                      label: const Text('Detener'),
                    ),
                  FilterChip(
                    selected: _autoSpeak,
                    avatar: Icon(
                      _autoSpeak ? Icons.volume_up : Icons.volume_off,
                      size: 18,
                    ),
                    label: const Text('Leer respuesta'),
                    onSelected: (value) async {
                      setState(() => _autoSpeak = value);
                      if (!value) {
                        await _stopSpeaking();
                      }
                    },
                  ),
                ],
              ),
            ],
          ),
        ),
        if (_error != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
            child: BannerNote(_error!),
          ),
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          padding: const EdgeInsets.fromLTRB(16, 10, 16, 8),
          child: Row(
            children: _quickPrompts
                .map(
                  (prompt) => Padding(
                    padding: const EdgeInsets.only(right: 8),
                    child: ActionChip(
                      label: Text(prompt),
                      onPressed: _sending ? null : () => _send(prompt),
                    ),
                  ),
                )
                .toList(),
          ),
        ),
        Expanded(
          child: ListView.builder(
            controller: _scrollController,
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
            itemCount: _messages.length + (_sending ? 1 : 0),
            itemBuilder: (context, index) {
              if (_sending && index == _messages.length) {
                return const Padding(
                  padding: EdgeInsets.symmetric(vertical: 12),
                  child: Row(
                    children: [
                      SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      ),
                      SizedBox(width: 10),
                      Text('Consultando al asistente...'),
                    ],
                  ),
                );
              }

              final msg = _messages[index];
              final isUser = msg.role == 'user';
              final bubbleColor = isUser
                  ? brand
                  : theme.colorScheme.surfaceContainerHighest;
              final textColor = isUser
                  ? Colors.white
                  : theme.colorScheme.onSurface;

              return Align(
                alignment: isUser
                    ? Alignment.centerRight
                    : Alignment.centerLeft,
                child: Container(
                  margin: const EdgeInsets.symmetric(vertical: 6),
                  padding: const EdgeInsets.all(12),
                  constraints: BoxConstraints(
                    maxWidth: MediaQuery.of(context).size.width * 0.82,
                  ),
                  decoration: BoxDecoration(
                    color: bubbleColor,
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            isUser ? 'Tú' : 'HomeGuard AI',
                            style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w700,
                              color: textColor.withValues(alpha: 0.85),
                            ),
                          ),
                          if (!isUser && msg.provider != null) ...[
                    const SizedBox(width: 6),
                    Flexible(
                      child: Text(
                        '· ',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 11,
                          color: textColor.withValues(alpha: 0.7),
                        ),
                      ),
                    ),
                  ],
                          if (!isUser) ...[
                            const SizedBox(width: 6),
                            InkWell(
                              onTap: () => _speak(msg.content),
                              child: Icon(
                                Icons.volume_up_outlined,
                                size: 16,
                                color: textColor.withValues(alpha: 0.8),
                              ),
                            ),
                          ],
                        ],
                      ),
                      const SizedBox(height: 4),
                      Text(
                        msg.content,
                        style: TextStyle(color: textColor, height: 1.4),
                      ),
                      if (msg.tools.isNotEmpty) ...[
                        const SizedBox(height: 8),
                        Wrap(
                          spacing: 6,
                          runSpacing: 4,
                          children: msg.tools
                              .map(
                                (tool) => Chip(
                                  visualDensity: VisualDensity.compact,
                                  label: Text(
                                    'Tool: $tool',
                                    style: const TextStyle(fontSize: 11),
                                  ),
                                ),
                              )
                              .toList(),
                        ),
                      ],
                    ],
                  ),
                ),
              );
            },
          ),
        ),
        SafeArea(
          top: false,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
            child: Row(
              children: [
                IconButton.filledTonal(
                  onPressed: _sending ? null : _toggleListening,
                  icon: Icon(_listening ? Icons.mic_off : Icons.mic),
                  tooltip: _listening ? 'Detener dictado' : 'Dictar por voz',
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: TextField(
                    controller: _controller,
                    enabled: !_sending,
                    textInputAction: TextInputAction.send,
                    onSubmitted: (value) => _send(value),
                    decoration: InputDecoration(
                      hintText: _listening
                          ? 'Habla ahora...'
                          : 'Escribí una consulta o comando...',
                      border: const OutlineInputBorder(),
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                IconButton.filled(
                  onPressed: _sending ? null : () => _send(_controller.text),
                  icon: const Icon(Icons.send),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}