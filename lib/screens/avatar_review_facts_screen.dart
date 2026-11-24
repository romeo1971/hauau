import 'package:flutter/material.dart';
import 'package:sunriza26/services/fact_review_service.dart';
import 'package:provider/provider.dart';
import 'package:sunriza26/services/localization_service.dart';
import '../widgets/avatar_bottom_nav_bar.dart';
import '../services/avatar_service.dart';
import '../services/avatar_section_session.dart';

class AvatarReviewFactsScreen extends StatefulWidget {
  final String avatarId;
  final String? fromScreen; // 'avatar-list' oder null

  const AvatarReviewFactsScreen({
    super.key,
    required this.avatarId,
    this.fromScreen,
  });

  @override
  State<AvatarReviewFactsScreen> createState() =>
      _AvatarReviewFactsScreenState();
}

class _AvatarReviewFactsScreenState extends State<AvatarReviewFactsScreen> {
  final FactReviewService _service = FactReviewService();
  final ScrollController _scrollController = ScrollController();

  List<FactItem> _facts = [];
  bool _isLoading = false;
  bool _isLoadingMore = false;
  bool _hasMore = false;
  String? _cursor;
  bool _loadFailed = false;
  int _request = 0;
  String _statusFilter = 'pending';
  final Set<String> _processing = {};

  @override
  void initState() {
    super.initState();
    _fetchFacts(reset: true);
    _scrollController.addListener(_onScroll);
  }

  @override
  void dispose() {
    _scrollController.dispose();
    super.dispose();
  }

  Future<void> _fetchFacts({bool reset = false, bool fresh = false}) async {
    if (!reset && (_isLoading || _isLoadingMore)) return;
    final request = ++_request;
    setState(() {
      if (reset) {
        _isLoading = true;
        _isLoadingMore = false;
        _loadFailed = false;
      } else {
        _isLoadingMore = true;
      }
    });
    try {
      final cursor = reset ? null : _cursor;
      final status = _statusFilter;
      final visit = AvatarSectionSession.lookup(widget.avatarId);
      Future<FactListResponse> fetch() =>
          _service.fetchFacts(widget.avatarId, status: status, cursor: cursor);
      final response =
          await (visit?.value(('facts', status, cursor), fetch, fresh: fresh) ??
              fetch());
      if (!mounted || request != _request) return;
      setState(() {
        if (reset) {
          _facts = List.of(response.items);
        } else {
          _facts.addAll(response.items);
        }
        _hasMore = response.hasMore;
        _cursor = response.nextCursor;
      });
    } catch (e) {
      if (!mounted || request != _request) return;
      setState(() => _loadFailed = true);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Fakten konnten nicht geladen werden: $e')),
      );
    } finally {
      if (mounted && request == _request) {
        setState(() {
          _isLoading = false;
          _isLoadingMore = false;
        });
      }
    }
  }

  void _onScroll() {
    if (_scrollController.position.pixels >=
            _scrollController.position.maxScrollExtent - 200 &&
        _hasMore &&
        !_isLoadingMore) {
      _fetchFacts();
    }
  }

  Future<void> _changeStatus(FactItem item, String status) async {
    if (_processing.contains(item.factId)) return;
    setState(() {
      _processing.add(item.factId);
    });

    try {
      final updated = await _service.updateFact(
        widget.avatarId,
        factId: item.factId,
        newStatus: status,
      );
      AvatarSectionSession.lookup(widget.avatarId)?.invalidateValues();
      if (!mounted) return;
      setState(() {
        _processing.remove(item.factId);
        _facts = _facts
            .map((f) => f.factId == updated.factId ? updated : f)
            .toList();
        if (_statusFilter != updated.status) {
          _facts.removeWhere((f) => f.factId == updated.factId);
        }
      });
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            status == 'approved'
                ? 'Fakt freigegeben'
                : (status == 'rejected'
                      ? 'Fakt abgelehnt'
                      : 'Fakt aktualisiert'),
          ),
        ),
      );
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _processing.remove(item.factId);
      });
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Aktualisierung fehlgeschlagen: $e')),
      );
    }
  }

  Future<void> _onFilterChanged(String status) async {
    setState(() {
      _statusFilter = status;
      _cursor = null;
      _facts = [];
      _hasMore = false;
    });
    await _fetchFacts(reset: true);
  }

  void _handleBackNavigation(BuildContext context) async {
    if (ModalRoute.of(context)?.settings.arguments != null &&
        Navigator.canPop(context)) {
      Navigator.pop(context);
      return;
    }
    if (widget.fromScreen == 'avatar-list') {
      // Von "Meine Avatare" → zurück zu "Meine Avatare" (ALLE Screens schließen)
      Navigator.pushNamedAndRemoveUntil(
        context,
        '/avatar-list',
        (route) => false,
      );
    } else {
      // Von anderen Screens → zurück zu Avatar Details
      final nav = Navigator.of(context);
      final avatarService = AvatarService();
      final avatar = await avatarService.getAvatar(widget.avatarId);
      if (!mounted) return;
      if (avatar != null) {
        nav.pushReplacementNamed('/avatar-details', arguments: avatar);
      } else {
        nav.pop();
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Faktenfreigabe'),
        backgroundColor: Colors.black,
        foregroundColor: Colors.white,
        scrolledUnderElevation: 0,
        surfaceTintColor: Colors.transparent,
        leading: IconButton(
          style: IconButton.styleFrom(
            overlayColor: Colors.white.withValues(alpha: 0.1),
          ),
          icon: const Icon(Icons.arrow_back, color: Colors.white),
          onPressed: () => _handleBackNavigation(context),
        ),
      ),
      body: Column(
        children: [
          const SizedBox.shrink(),
          _buildFilterBar(),
          Expanded(
            child: RefreshIndicator(
              onRefresh: () => _fetchFacts(reset: true, fresh: true),
              child: _isLoading
                  ? const Center(child: CircularProgressIndicator())
                  : _loadFailed && _facts.isEmpty
                  ? Center(
                      child: IconButton(
                        tooltip: MaterialLocalizations.of(
                          context,
                        ).refreshIndicatorSemanticLabel,
                        icon: const Icon(Icons.refresh),
                        onPressed: () => _fetchFacts(reset: true, fresh: true),
                      ),
                    )
                  : _facts.isEmpty
                  ? ListView(
                      children: const [
                        SizedBox(height: 120),
                        Center(child: Text('Keine Fakten gefunden.')),
                      ],
                    )
                  : ListView.builder(
                      controller: _scrollController,
                      padding: const EdgeInsets.symmetric(
                        horizontal: 16,
                        vertical: 12,
                      ),
                      itemCount: _facts.length + (_isLoadingMore ? 1 : 0),
                      itemBuilder: (context, index) {
                        if (index >= _facts.length) {
                          return const Padding(
                            padding: EdgeInsets.all(16.0),
                            child: Center(child: CircularProgressIndicator()),
                          );
                        }
                        final fact = _facts[index];
                        final processing = _processing.contains(fact.factId);
                        return Card(
                          margin: const EdgeInsets.only(bottom: 12),
                          color: const Color(0xFF111111),
                          child: Padding(
                            padding: const EdgeInsets.all(16.0),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  fact.factText,
                                  style: const TextStyle(
                                    fontSize: 16,
                                    fontWeight: FontWeight.w600,
                                    color: Colors.white,
                                  ),
                                ),
                                const SizedBox(height: 8),
                                Wrap(
                                  spacing: 12,
                                  runSpacing: 6,
                                  children: [
                                    _buildChip(
                                      'Confidence: ${(fact.confidence * 100).toStringAsFixed(0)}%',
                                    ),
                                    _buildChip('Scope: ${fact.scope}'),
                                    _buildChip(
                                      context.read<LocalizationService>().t(
                                        'facts.status.${fact.status}',
                                      ),
                                    ),
                                  ],
                                ),
                                const SizedBox(height: 8),
                                if (fact.authorDisplayName != null ||
                                    fact.authorEmail != null)
                                  Text(
                                    'Quelle: ${fact.authorDisplayName ?? ''} ${fact.authorEmail ?? ''}'
                                        .trim(),
                                    style: TextStyle(
                                      color: Colors.grey.shade400,
                                      fontSize: 12,
                                    ),
                                  ),
                                if (fact.history.isNotEmpty) ...[
                                  const SizedBox(height: 12),
                                  const Text(
                                    'Historie',
                                    style: TextStyle(
                                      color: Colors.white70,
                                      fontWeight: FontWeight.w500,
                                    ),
                                  ),
                                  const SizedBox(height: 4),
                                  Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: fact.history
                                        .map(
                                          (h) => Text(
                                            '${DateTime.fromMillisecondsSinceEpoch(h.at).toLocal()} - ${h.action}${h.note != null ? ' (${h.note})' : ''}',
                                            style: TextStyle(
                                              color: Colors.grey.shade500,
                                              fontSize: 11,
                                            ),
                                          ),
                                        )
                                        .toList(),
                                  ),
                                ],
                                const SizedBox(height: 12),
                                Row(
                                  children: [
                                    if (_statusFilter == 'pending') ...[
                                      Expanded(
                                        child: ElevatedButton.icon(
                                          onPressed: processing
                                              ? null
                                              : () => _changeStatus(
                                                  fact,
                                                  'approved',
                                                ),
                                          icon: processing
                                              ? const SizedBox(
                                                  width: 14,
                                                  height: 14,
                                                  child:
                                                      CircularProgressIndicator(
                                                        strokeWidth: 1.5,
                                                      ),
                                                )
                                              : const Icon(Icons.check),
                                          label: const Text('Freigeben'),
                                          style: ElevatedButton.styleFrom(
                                            backgroundColor:
                                                Colors.green.shade600,
                                            foregroundColor: Colors.white,
                                          ),
                                        ),
                                      ),
                                      const SizedBox(width: 12),
                                      Expanded(
                                        child: ElevatedButton.icon(
                                          onPressed: processing
                                              ? null
                                              : () => _changeStatus(
                                                  fact,
                                                  'rejected',
                                                ),
                                          icon: const Icon(Icons.close),
                                          label: const Text('Ablehnen'),
                                          style: ElevatedButton.styleFrom(
                                            backgroundColor:
                                                Colors.red.shade600,
                                            foregroundColor: Colors.white,
                                          ),
                                        ),
                                      ),
                                    ] else ...[
                                      Expanded(
                                        child: ElevatedButton.icon(
                                          onPressed: processing
                                              ? null
                                              : () => _changeStatus(
                                                  fact,
                                                  'deleted',
                                                ),
                                          icon: const Icon(
                                            Icons.delete_outline,
                                          ),
                                          label: const Text('Löschen'),
                                          style: ElevatedButton.styleFrom(
                                            backgroundColor:
                                                Colors.red.shade700,
                                            foregroundColor: Colors.white,
                                          ),
                                        ),
                                      ),
                                    ],
                                  ],
                                ),
                              ],
                            ),
                          ),
                        );
                      },
                    ),
            ),
          ),
        ],
      ),
      bottomNavigationBar: AvatarBottomNavBar(
        avatarId: widget.avatarId,
        currentScreen: 'facts',
      ),
    );
  }

  Widget _buildFilterBar() {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
      child: Row(
        children: [
          Text(
            context.read<LocalizationService>().t('Status:'),
            style: const TextStyle(color: Colors.white70),
          ),
          const SizedBox(width: 12),
          DropdownButton<String>(
            value: _statusFilter,
            dropdownColor: const Color(0xFF1C1C1E),
            underline: const SizedBox.shrink(),
            style: const TextStyle(color: Colors.white),
            items: [
              DropdownMenuItem(
                value: 'pending',
                child: Text(
                  context.read<LocalizationService>().t('facts.status.pending'),
                ),
              ),
              DropdownMenuItem(
                value: 'approved',
                child: Text(
                  context.read<LocalizationService>().t(
                    'facts.status.approved',
                  ),
                ),
              ),
              DropdownMenuItem(
                value: 'rejected',
                child: Text(
                  context.read<LocalizationService>().t(
                    'facts.status.rejected',
                  ),
                ),
              ),
            ],
            onChanged: (value) {
              if (value == null || value == _statusFilter) return;
              _onFilterChanged(value);
            },
          ),
          const Spacer(),
          IconButton(
            tooltip: context.read<LocalizationService>().t(
              'avatars.refreshTooltip',
            ),
            icon: const Icon(Icons.refresh, color: Colors.white70),
            onPressed: () => _fetchFacts(reset: true, fresh: true),
          ),
        ],
      ),
    );
  }

  Widget _buildChip(String text) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
      decoration: BoxDecoration(
        color: const Color(0x22FFFFFF),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Text(
        text,
        style: const TextStyle(color: Colors.white70, fontSize: 12),
      ),
    );
  }
}
