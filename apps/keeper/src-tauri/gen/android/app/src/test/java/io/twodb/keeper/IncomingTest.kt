package io.twodb.keeper

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class IncomingTest {
  @Test fun sharedUrlsAreExplicitAndNotArbitrarySchemes() {
    assertEquals("https://example.com/a", Incoming.textUrl("https://example.com/a\nA useful page"))
    assertEquals("", Incoming.textUrl("file:///private/data"))
    assertEquals("", Incoming.textUrl("javascript:alert(1)"))
    assertEquals("", Incoming.textUrl("A useful note"))
  }

  @Test fun fileShareAndScreenshotUseTheSameDurableByteHandoff() {
    val file = File.createTempFile("keeper-share", ".png")
    try {
      val bytes = ByteArray(32 * 1024) { (it % 251).toByte() }
      file.writeBytes(bytes)
      val part = Incoming.FilePart("screen.png", "image/png", file)
      val request = Incoming.Request("capture-${System.nanoTime()}", "Screenshot", "", "Android consent granted", null, listOf(part))
      Incoming.put(request)
      assertArrayEquals(bytes, NativeIntake.bytes(request.stableId, 0))
      // The identical handoff may be retried, but a stable id cannot change its content.
      Incoming.put(request)
      assertThrows(IllegalStateException::class.java) { Incoming.put(request.copy(title = "Different content")) }
      Incoming.discard(request.stableId)
      assertNull(Incoming.get(request.stableId))
      assertTrue(!file.exists())
    } finally {
      file.delete()
    }
  }

  @Test fun captureIsOnePngWithinAttachmentLimits() {
    assertTrue(NativeIntake.screenshotId().isNotBlank())
    assertTrue(NativeIntake.screenshotTitle().startsWith("Screenshot "))
    assertEquals(25L * 1024 * 1024, NativeIntake.MAX_FILE)
    assertEquals(20, NativeIntake.MAX_FILES)
  }
}
