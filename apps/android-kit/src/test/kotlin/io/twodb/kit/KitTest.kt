package io.twodb.kit

import android.content.Context
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import io.twodb.kit.testing.*
import kotlinx.coroutines.*
import kotlinx.coroutines.test.*
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class KitTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val one = FakeWorkspace("one", server = "https://a.example.com")
    private val two = FakeWorkspace("two", server = "https://b.example.com").apply { called = "Office" }
    private fun TestScope.kit(b: AppBridge, open: suspend () -> AppBridge = { b }) = Kit(context, KitApp("Cord", "twodb-cord://signed-in", open), backgroundScope)
    private val Kit.shown get() = (session.value as? Session.In)?.workspace?.home?.id

    @Test fun nobodyIsSignedIn() = runTest { val k = kit(FakeBridge()); k.start(); assertEquals(Session.SignedOut, k.session.value) }

    @Test fun theLastWorkspaceOpensAgainWithItsName() = runTest {
        val b = FakeBridge(one, two)
        val k = kit(b)
        k.start(); runCurrent()
        assertEquals("one", k.shown)
        assertEquals(mapOf("one" to "Garden", "two" to "b.example.com"), k.names.value)
        k.choose("two"); runCurrent()
        // The next time the app starts, without a network.
        two.state.value = SyncState()
        val again = kit(b)
        again.start(); runCurrent()
        assertEquals("two", again.shown)
        assertEquals(mapOf("one" to "Garden", "two" to "Office"), again.names.value)
    }
    @Test fun whatCannotBeOpenedSaysWhyAndCanBeTriedAgain() = runTest {
        val b = FakeBridge(one)
        var tries = 0
        val k = kit(b) { if (++tries == 1) throw wrong("secrets.not_now", "The phone is locked.") else b }
        k.start()
        assertEquals(Session.Failed("The phone is locked."), k.session.value)
        k.start(); runCurrent()
        assertEquals("one", k.shown)
        k.start()
        assertEquals(2, tries)
    }
    @Test fun theLibraryIsOpenedOnce() = runTest {
        var opened = 0
        val b = FakeBridge(one)
        val k = kit(b) { opened++; delay(100); b }
        List(5) { async { k.bridge() } }.awaitAll()
        assertEquals(1, opened)
    }
    @Test fun signingInWithTheBrowser() = runTest {
        val b = FakeBridge()
        val k = kit(b)
        k.start()
        b.fail = wrong("server.not_twodb", "There is no TwoDB.")
        assertNull(k.startSignIn("x"))
        assertEquals(SignInState.Failed("There is no TwoDB."), k.signIn.value)
        b.fail = null
        assertEquals("https://a.example.com/sign-in", k.startSignIn(" a.example.com "))
        assertEquals(SignInState.InBrowser to "a.example.com", k.signIn.value to k.lastServer)
        b.next = one
        k.finishSignIn(Uri.parse("twodb-cord://signed-in?code=1")); runCurrent()
        assertEquals(listOf("one", SignInState.Ready, 1), listOf(k.shown, k.signIn.value, k.arrivals.value))
        for ((link, ours) in listOf("twodb-cord://signed-in?code=1" to true, "twodb-cord://signed-in/?code=1" to true, "twodb-engage://signed-in?code=1" to false, "twodb-cord://other?code=1" to false, "twodb-cord://signed-in/more?code=1" to false, "https://signed-in" to false, "twodb-cord:x" to false)) assertEquals(link, ours, k.isReturn(Uri.parse(link)))
    }
    @Test fun severalWorkspacesInOneSignIn() = runTest {
        val b = FakeBridge().apply { next = two; beside = one }
        val k = kit(b)
        k.finishSignIn(Uri.parse("twodb-cord://signed-in?code=1"))
        assertEquals("two" to 2, k.shown to k.homes.value.size)
    }
    @Test fun whoeverStopsWaitingIsNoFailure() = runTest {
        val k = kit(FakeBridge(one)) { awaitCancellation() }
        val opening = backgroundScope.launch { k.start() }
        runCurrent(); opening.cancel(); runCurrent()
        assertEquals(Session.Opening, k.session.value)
    }
    @Test fun nothingIsLeftOfTheNameAfterSigningOut() = runTest {
        val b = FakeBridge(one)
        val k = kit(b)
        k.start(); runCurrent()
        k.signOut("one", true)
        one.state.value = SyncState()
        b.all += one; k.start(); runCurrent()
        assertEquals(mapOf("one" to "a.example.com"), k.names.value)
    }
    @Test fun signingInWithACode() = runTest {
        val b = FakeBridge()
        val k = kit(b)
        k.start()
        val waiting = backgroundScope.launch { k.signInWithCode("a.example.com") }
        runCurrent()
        assertEquals(SignInState.Code("ABCD-EFGH"), k.signIn.value)
        // A gap in the network is no reason to begin again.
        b.fail = unreachable; advanceTimeBy(7000)
        assertEquals(SignInState.Code("ABCD-EFGH"), k.signIn.value)
        b.fail = null; b.allowed.complete(one); advanceTimeBy(3001); runCurrent()
        assertEquals("one" to SignInState.Ready, k.shown to k.signIn.value)
        assertTrue(waiting.isCompleted)
    }
    @Test fun aCodeThatExpiresOrIsCancelled() = runTest {
        val b = FakeBridge()
        val k = kit(b)
        val job = backgroundScope.launch { k.signInWithCode("a") }
        runCurrent()
        b.fail = wrong("pairing.expired", "The code is too old."); advanceTimeBy(3001)
        assertEquals(SignInState.Failed("The code is too old."), k.signIn.value)
        assertTrue(job.isCompleted)
        b.fail = null
        val next = backgroundScope.launch { k.signInWithCode("a") }
        runCurrent(); next.cancel(); k.stopSignIn()
        val before = b.calls.size
        advanceTimeBy(60_000)
        assertEquals(SignInState.Ready to before, k.signIn.value to b.calls.size)
    }
    @Test fun signingOutShowsTheOtherOne() = runTest {
        val b = FakeBridge(one, two)
        val k = kit(b)
        k.start(); runCurrent()
        b.unsent += "one"
        try { k.signOut("one", false); fail() } catch (e: BridgeException) { assertEquals("workspace.unsent", e.code) }
        assertEquals("one", k.shown)
        b.told = false
        assertFalse(k.signOut("one", true))
        assertEquals("two", k.shown)
        // One that is not shown.
        b.all += one; k.start(); k.signOut("one", true); assertEquals("two", k.shown)
        k.signOut("two", true)
        assertEquals(Session.SignedOut, k.session.value)
    }
    @Test fun aWorkspaceThatWasTakenAway() = runTest {
        val b = FakeBridge(one, two)
        val k = kit(b)
        k.start(); runCurrent()
        b.removed.send(Removed(one.home, "access_removed", true)); runCurrent()
        assertEquals("two", k.shown)
        assertEquals(listOf("Garden"), k.removed.value.map { it.second })
        b.removed.send(Removed(two.home, "away_too_long", false)); runCurrent()
        assertEquals(Session.SignedOut, k.session.value)
        assertEquals(2, k.removed.value.size)
    }
    @Test fun connectionsCloseHalfAMinuteAfterLeaving() = runTest {
        val b = FakeBridge(one)
        val k = kit(b)
        k.start(); k.seen(); runCurrent()
        assertEquals(listOf<Any?>(true, true, true), listOf(k.onScreen.value, k.awake.value, b.inFront))
        k.left(); advanceTimeBy(29_000)
        assertEquals(listOf<Any?>(false, true, false), listOf(k.onScreen.value, k.awake.value, b.inFront))
        // Back in time: it goes on.
        k.seen(); advanceTimeBy(60_000)
        assertTrue(k.awake.value)
        k.left(); advanceTimeBy(30_001)
        assertFalse(k.awake.value)
        k.seen(); runCurrent()
        assertTrue(k.awake.value)
    }
}
