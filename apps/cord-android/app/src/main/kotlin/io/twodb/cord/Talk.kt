package io.twodb.cord

import io.twodb.kit.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update

/** What one screen with messages knows beside the messages. Without Compose, so that it can be tested. */
class Talk(private val store: Store, val place: Place, private val scope: CoroutineScope) {
    /** Where to scroll to. Another [turn] each time, so the same place can be asked for again. */
    data class GoTo(val key: String, val center: Boolean, val turn: Int)
    data class State(
        val goTo: GoTo? = null, val newAfter: Long? = null,
        /** Shown for a moment, after jumping to it. */
        val marked: String? = null, val selected: Set<String> = emptySet(),
    )
    val state = MutableStateFlow(State())
    /** For the user, such as `This message is not there any more.` */
    var say: (String) -> Unit = {}
    /** The message is not in this place, but in the chat of this thread. */
    var elsewhere: (Route) -> Unit = {}
    /** Which message was at the bottom when the screen was left, and how far. */
    var left: Pair<String, Int>? = null
    /** The last [GoTo] that was done. Before the first one, nothing counts as seen. */
    var went = 0
    private var turn = 0
    private var begun = false
    private val work = SupervisorJob(scope.coroutineContext[Job])
    fun close() = work.cancel()
    private fun go(work: suspend () -> Unit) = (scope + this.work).launchCatching({ say(it.words) }, work)
    private fun move(key: String, center: Boolean) = state.update { it.copy(goTo = GoTo(key, center, ++turn)) }

    /** The first time, and with [at] each time. */
    fun open(at: String? = null) {
        if (at != null) { begun = true; jump(at); return }
        if (begun) return
        begun = true
        (scope + work).launchCatching({}) {
            val to = store.open(place)
            state.update { it.copy(newAfter = to.after) }
            move(to.key, false)
        }
    }
    fun jump(id: String) = go {
        try { store.open(place, id) } catch (e: BridgeException) { say(if (e.code == "cord.not_found") "This message is not there any more." else e.reason); return@go }
        if (store.places.value[place.key]?.messages?.any { it.message.id == id } != true) {
            // A thread can quote something from the chat, and the other way round.
            if (place.thread != null) elsewhere(Route.Talk(Place(place.chat), id)) else say("This message is in a thread.")
            return@go
        }
        move(id, true)
        state.update { it.copy(marked = id) }
        delay(2200)
        state.update { if (it.marked == id) it.copy(marked = null) else it }
    }
    private var pulling: Job? = null
    /** While the scroll bar is pulled: only the newest wish counts. */
    fun pull(number: Long) { pulling?.cancel(); pulling = go { store.openAt(place, number)?.let { move(it, true) } } }
    fun toEnd() = go { store.open(place, end = true); move("end", false) }

    fun select(id: String) = state.update { it.copy(selected = if (id in it.selected) it.selected - id else it.selected + id) }
    fun selectNothing() = state.update { it.copy(selected = emptySet()) }

    //== Writing
    private val key get() = place.key
    private fun people(c: ChatInfo) = c.members.filter { it.user_id != store.me }.map { Named(it.user_id, store.nameOf(it.user_id)) }
    /** `<@all>` counts for everybody in a small group, and from admins. */
    fun everybody(c: ChatInfo) = c.group && (c.members.size <= 20 || c.admin(store.me))
    /** Whom one can mention here. */
    fun names(c: ChatInfo): List<String> = namesOf(people(c)).values + if (everybody(c)) listOf("all") else emptyList()

    fun type(text: String) { store.setDraft(key) { it.copy(text = text) }; if (text.isNotEmpty() && store.draft(key).editing == null) store.typing(place) }
    fun quote(m: MessageInfo) = store.setDraft(key) { d -> if (d.editing != null) d.copy(quote = m, editing = null, text = d.kept, kept = "") else d.copy(quote = m) }
    fun edit(m: MessageInfo, c: ChatInfo) = store.setDraft(key) { d -> d.copy(editing = m, kept = if (d.editing != null) d.kept else d.text, text = withNames(m.message.text, people(c)), quote = null) }
    fun stopEditing() = store.setDraft(key) { it.copy(editing = null, text = it.kept, kept = "") }
    fun dropQuote() = store.setDraft(key) { it.copy(quote = null) }
    fun ready(d: Draft) = d.text.isNotBlank() || d.files.isNotEmpty() && d.editing == null || d.editing?.attachments?.isNotEmpty() == true
    /** What was written comes back if it cannot be kept. */
    fun send(c: ChatInfo) {
        val d = store.draft(key)
        val text = withIds(d.text.trim(), people(c), everybody(c))
        if (!ready(d)) return
        if (d.editing != null) {
            stopEditing()
            if (text != d.editing.message.text) go { store.edit(d.editing.message.id, text) }
            return
        }
        store.setDraft(key) { Draft(also = it.also) }
        sending(d) { store.send(place, text, d.files, d.quote?.message?.id, d.also) }
    }
    fun sendVoice(f: NewFile) {
        val d = store.draft(key)
        dropQuote()
        sending(Draft(quote = d.quote)) { store.send(place, "", listOf(f), d.quote?.message?.id, d.also, voice = true) }
    }
    /** Also when the screen is left at once. */
    private fun sending(d: Draft, send: suspend () -> Unit) = scope.launchCatching({ e ->
        say(e.words)
        store.setDraft(key) { now -> if (now.text.isEmpty() && now.files.isEmpty()) d.copy(also = now.also) else now }
    }) {
        send()
        if (store.places.value[key]?.after == true) store.open(place, end = true)
        move("end", false)
    }
    fun change(work: suspend Store.() -> Unit) = go { store.work() }
}
