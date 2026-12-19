import type { Sample } from "../metrics"
import { accessDenied, probe, Runtime, shell } from "./host"

type Batch = { directory: string; finished: boolean; error?: unknown }
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

// The app owns the lifetime of this Shell.run. Only one result exists at a time.
// Create a request only when due. Removing the session directory ends the batch.
export class Sampler {
  private batch?: Batch
  private single = false
  private epoch = 0

  close() {
    this.epoch++
    const batch = this.batch
    this.batch = undefined
    if (batch) {
      // The script may exit immediately after unmount. Only our own temporary result lives here.
      try {
        FileManager.removeSync(batch.directory)
      } catch {
        // If the directory is inaccessible the worker still has an idle timeout.
      }
    }
  }

  async read(mode: Runtime, screen: boolean): Promise<Sample> {
    if (mode !== "system" || this.single) return probe<Sample>(mode, "sample", screen)
    // The Mac may have slept beyond the worker's idle timeout.
    if (this.batch?.finished) this.close()
    const epoch = this.epoch
    try {
      return await this.readBatch(epoch)
    } catch (error) {
      if (epoch !== this.epoch) throw error
      const shellFailed = this.batch?.error === error
      this.close()
      if (shellFailed && accessDenied(error)) throw error
      // Some hosts restrict access to their temporary directory. Keep one-shot sampling available.
      this.single = true
      return probe<Sample>(mode, "sample", screen)
    }
  }

  private async readBatch(epoch: number): Promise<Sample> {
    let batch = this.batch
    const cold = !batch
    if (!batch) {
      const directory = FileManager.temporaryDirectory + "/SysInfo-sampling-v1/" + UUID.string()
      await FileManager.createDirectory(directory, true)
      if (this.epoch !== epoch) {
        await FileManager.remove(directory)
        throw Error("采样已停止")
      }
      const job: Batch = { directory, finished: false }
      this.batch = batch = job
      void shell("/usr/bin/python3 -B -E -S collectors/sample.py", 560, {
        SYSINFO_MAJOR: Device.systemVersion.split(".")[0],
        SYSINFO_BATCH: directory,
      })
        .catch((error) => {
          job.error = error
        })
        .finally(() => {
          job.finished = true
        })
    } else {
      await FileManager.writeAsString(batch.directory + "/request", "")
    }
    const file = batch.directory + "/result"
    const deadline = Date.now() + 3000
    let delay = cold ? 120 : 24
    do {
      await wait(delay)
      if (epoch !== this.epoch) throw Error("采样已停止")
      if (batch.error) throw batch.error
      if (await FileManager.exists(file)) {
        const { sample, last } = JSON.parse(await FileManager.readAsString(file)) as {
          sample: Sample
          last: boolean
        }
        if (last && this.batch === batch) this.close()
        else await FileManager.remove(file)
        return sample
      }
      delay = Math.min(160, delay * 2)
    } while (!batch.finished && Date.now() < deadline)
    throw Error("采样进程未响应")
  }
}
