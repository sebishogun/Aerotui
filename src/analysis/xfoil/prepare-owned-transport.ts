/** Preparation only: callers must explicitly inject an unstarted owner launcher. */
import { basename } from "node:path";
import { createXfoilJobRecord, type XfoilJobRecordIo, type XfoilJobRecorder } from "../../integrations/xfoil-job-record";
import { SupervisorProtocolError } from "../../integrations/native-supervisor-protocol";
import { observePreparedXfoilReceipts, type XfoilPreparedHelper, type XfoilPreparedReceiptSource } from "./prepared-receipts";
import { XfoilPrelaunchRecordError, type XfoilOwnedTransport } from "./wrapper";

export type XfoilPreparationLauncher = (
	commands: string[],
	options: Parameters<XfoilOwnedTransport>[1],
	workspace: string,
) => Omit<Awaited<ReturnType<XfoilOwnedTransport>>, "prelaunch" | "completion"> & {
	helper: XfoilPreparedHelper;
	receipts: XfoilPreparedReceiptSource;
	exit: Awaited<ReturnType<XfoilOwnedTransport>>["completion"]["exit"];
	/** The launcher itself must not commit START. */
	start(): undefined;
};

/** No default launcher and no native executable discovery, build, or spawn. */
export function createPreparedXfoilTransport(
	launch: XfoilPreparationLauncher, recordIo?: XfoilJobRecordIo,
): XfoilOwnedTransport {
	return async (commands, options, workspace, authorizeLaunch) => {
		let recorder: XfoilJobRecorder;
		try {
			recorder = await createXfoilJobRecord(workspace, basename(workspace), recordIo);
		} catch (cause) {
			throw new XfoilPrelaunchRecordError(workspace, cause);
		}

		// No await between the permission check and the injected launcher.
		authorizeLaunch();
		const owner = launch(commands, options, workspace);
		const helperPid = owner.helper.pid;
		let stopped = false;
		const requestStop = () => {
			if (stopped) return;
			stopped = true;
			return owner.requestStop?.();
		};
		const receipts = observePreparedXfoilReceipts(owner.helper, owner.receipts, options?.timeoutMs, requestStop);
		return {
			capture: owner.capture,
			completion: { exit: owner.exit, receipt: receipts.terminal },
			callerInitiatedStop: owner.callerInitiatedStop?.bind(owner),
			requestStop,
			handoffOnShutdown() {
				receipts.detach();
				owner.handoffOnShutdown?.();
			},
			retirement: owner.retirement,
			prelaunch: {
				async persistIdentity() {
					await receipts.ready;
					receipts.assertReady();
					if (stopped || options?.signal?.aborted) return;
					await recorder.persistOwner(helperPid);
				},
				start() {
					if (stopped) throw new SupervisorProtocolError("STOP revoked READY permission to START");
					return receipts.commitStart(() => owner.start());
				},
			},
		};
	};
}
