package io.twodb.engage

import android.net.Uri
import android.util.Log
import io.twodb.kit.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonElement

/** A file of the mail. [error] if it could not be attached. */
data class NewFile(val row: DraftFile, val busy: Boolean = false, val error: String? = null, val from: Uri? = null)
enum class Saving(val label: String) { Same(""), Waiting(""), Now("Saving…"), Saved("Saved"), Elsewhere("Not saved"), Failed("Not saved") }

/**
 * One mail that is being written. It belongs to the workspace, not to the screen, so nothing is lost when that is left. Saved some time after the last change; only one save runs at a time, and each says which version it is based on, so nothing that
 * was written on another device is lost without asking.
 */
class Writing(private val c: EngageSession, start: Draft, files: List<DraftFile>, /** Not saved anywhere yet. */ isNew: Boolean, private val copies: List<DraftFile> = emptyList(), private val pause: Long = 2000) {
    data class State(val draft: Draft, val files: List<NewFile> = emptyList(), val saving: Saving = Saving.Same, val problem: String? = null, val problemCode: String? = null, val sending: Boolean = false)
    private val store get() = c.store
    private val scope: CoroutineScope get() = c.scope
    val state = MutableStateFlow(State(start, files.map { NewFile(it) }))
    val id = start.id
    val draft get() = state.value.draft
    val locked get() = draft.state !in OPEN
    private var readAt: Long? = if (isNew) null else start.edited_at
    val exists get() = readAt != null
    private var dirty = false
    /** The user has done something with it. Otherwise it is thrown away when it is closed. */
    private var touched = !isNew
    private var ended = false
    private var timer: Job? = null
    private val line = Mutex()

    fun start() {
        for (row in copies) { state.update { it.copy(files = it.files + NewFile(row, true)) }; scope.launch { copy(row) } }
    }
    fun change(edit: (Draft) -> Draft) {
        val new = edit(draft)
        if (new == draft || ended) return
        touched = true
        dirty = true
        state.update { it.copy(draft = edit(it.draft), saving = if (it.saving == Saving.Elsewhere) it.saving else Saving.Waiting, problem = null) }
        later(pause)
    }
    private fun later(wait: Long) {
        timer?.cancel()
        if (!ended && state.value.saving != Saving.Elsewhere) timer = scope.launch { delay(wait); try { flush() } catch (e: BridgeException) { Log.i(LOG, "draft: $e") } }
    }
    /** Saves what is not saved yet. With [always] also a draft without a change, so that files can be added to it. */
    suspend fun flush(always: Boolean = false): Unit = line.withLock {
        while (!ended && (dirty || always && !exists)) {
            if (state.value.saving == Saving.Elsewhere) throw BridgeException(state.value.problemCode.orEmpty(), ELSEWHERE)
            dirty = false
            state.update { it.copy(saving = Saving.Now) }
            try {
                val saved = store.ask<Draft>("engage.draft.save", "draft" to row(draft), "read_at" to js(readAt))
                readAt = saved.edited_at
                state.update { it.copy(draft = it.draft.copy(edited_at = saved.edited_at, state = saved.state, problem = saved.problem), saving = if (dirty) Saving.Waiting else Saving.Saved, problem = null, problemCode = null) }
            } catch (e: BridgeException) {
                dirty = true
                // Trying again does not help if somebody else changed, sent or deleted it.
                val elsewhere = e.code == "engage.draft_changed" || exists && (e.code == "engage.already_sent" || e.code == "engage.not_found")
                state.update { it.copy(saving = if (elsewhere) Saving.Elsewhere else Saving.Failed, problem = if (elsewhere) null else e.reason, problemCode = e.code) }
                if (!elsewhere) later(pause * 5)
                throw e
            }
        }
    }
    /** Overwrites what was written elsewhere. If that is gone, this goes into a new draft. */
    suspend fun keepMine(): Writing {
        val theirs = store.ask<List<DraftDetails>>("engage.draft.list").firstOrNull { it.draft.id == id }?.draft
        if (theirs != null && theirs.state in OPEN) {
            readAt = theirs.edited_at
            dirty = true
            state.update { it.copy(saving = Saving.Waiting) }
            flush()
            return this
        }
        ended = true
        return c.begin(draft.copy(id = Ids.new(), state = "draft", send_at = null, problem = null, edited_at = 0)).also { it.touch(); if (state.value.files.isNotEmpty()) c.say("This is a new draft now. Attach the files again.") else c.say("This is a new draft now.") }
    }
    /** As if the user had written it. */
    fun touch() { touched = true; dirty = true; later(0) }
    fun end() { ended = true; timer?.cancel() }
    /** The screen is left. An answer without a word is thrown away, everything else is kept. */
    suspend fun close() {
        if (ended) return
        if (!touched) { end(); if (exists) store.tell("engage.draft.delete", "id" to js(id)); c.forget(this); return }
        flush()
        c.forget(this)
    }

    //== Files
    private fun put(id: String, change: (NewFile) -> NewFile?) = state.update { s -> s.copy(files = s.files.mapNotNull { if (it.row.id == id) change(it) else it }) }
    suspend fun attach(all: List<Uri>) {
        touched = true
        for (u in all) {
            val wait = NewFile(DraftFile(id, Ids.new(), c.files.nameOf(u), "application/octet-stream", 0), true, from = u)
            state.update { it.copy(files = it.files + wait) }
            add(wait)
        }
    }
    private suspend fun add(f: NewFile) {
        try {
            val copy = c.files.take(f.from!!)
            try {
                flush(true)
                val row = KitJson.decodeFromJsonElement(DraftFile.serializer(), store.tell("engage.device.draft.attach", "draft" to js(id), "name" to js(copy.name), "kind" to js(copy.kind), files = listOf(FileToSend("", copy.path))))
                val there = state.value.files.any { it.row.id == f.row.id }
                // It was taken away meanwhile.
                if (!there) store.tell("engage.draft.attach", "file" to row(row), "remove" to js(true)) else put(f.row.id) { NewFile(row) }
            } finally { java.io.File(copy.path).delete() }
        } catch (e: NoFile) { put(f.row.id) { it.copy(busy = false, error = e.reason) } } catch (e: BridgeException) { put(f.row.id) { it.copy(busy = false, error = e.reason) } }
    }
    private suspend fun copy(row: DraftFile) {
        try { flush(true); store.tell("engage.draft.attach", "file" to row(row), "remove" to js(false)); put(row.id) { it.copy(busy = false, error = null) } } catch (e: BridgeException) { put(row.id) { it.copy(busy = false, error = e.reason) } }
    }
    suspend fun again(f: NewFile) { put(f.row.id) { it.copy(busy = true, error = null) }; if (f.from != null) add(f) else copy(f.row) }
    suspend fun remove(f: NewFile) {
        touched = true
        put(f.row.id) { null }
        if (!f.busy && f.error == null) store.tell("engage.draft.attach", "file" to row(f.row), "remove" to js(true))
    }

    //== Sending
    /** Why it cannot be sent now, or null. */
    fun wrong(): String? {
        val people = draft.recipients + draft.cc + draft.bcc
        val s = state.value
        return when {
            people.isEmpty() -> "Add somebody who gets it."
            people.any { !isAddress(it.address) } -> "“${people.first { !isAddress(it.address) }.address}” is no address."
            s.files.any { it.error != null } -> "Remove the file that could not be attached, or try it again."
            s.files.any { it.busy } -> "Wait until all files are attached."
            else -> null
        }
    }
    /** Gives the draft as it waits to be sent. */
    suspend fun send(at: Long?): Draft {
        touched = true
        state.update { it.copy(sending = true) }
        try {
            flush(true)
            val queued = store.ask<Draft>("engage.draft.send", "id" to js(id), "at" to js(at))
            end()
            c.forget(this)
            return queued
        } finally { state.update { it.copy(sending = false) } }
    }
    /** Gives a way back, if there was anything in it. */
    suspend fun discard(): (() -> Writing)? {
        end()
        line.withLock { if (exists) store.tell("engage.draft.delete", "id" to js(id)) }
        c.forget(this)
        val d = draft
        if (isEmptyHtml(Parts.of(d.html).text) && d.subject.isBlank() && (d.recipients + d.cc + d.bcc).isEmpty()) return null
        return { c.begin(d.copy(id = Ids.new(), state = "draft", send_at = null, problem = null, edited_at = 0)).also { it.touch(); if (state.value.files.isNotEmpty()) c.say("The files have to be attached again.") } }
    }
    companion object {
        val OPEN = setOf("draft", "failed", "unsure")
        const val ELSEWHERE = "This draft was changed on another device."
    }
}
private fun row(f: DraftFile): JsonElement = KitJson.encodeToJsonElement(DraftFile.serializer(), f)
private fun row(d: Draft): JsonElement = KitJson.encodeToJsonElement(Draft.serializer(), d)

