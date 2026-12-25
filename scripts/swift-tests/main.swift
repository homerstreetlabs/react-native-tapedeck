// Tests for the queue logic in ios/Vendor/SwiftAudioEx/QueueManager.swift.
// Run with `yarn test:swift` on a Mac. The library has no Xcode test target,
// so this compiles the source file next to the tests as a command-line tool.

import Foundation

final class DelegateSpy: QueueManagerDelegate {
    weak var queue: QueueManager<String>?
    var calls: [String] = []

    // The player selects the first track the same way.
    func onReceivedFirstItem() {
        calls.append("receivedFirstItem")
        _ = try? queue?.jump(to: 0)
    }
    func onCurrentItemChanged() { calls.append("currentItemChanged") }
    func onSkippedToSameCurrentItem() { calls.append("skippedToSameCurrentItem") }
}

var checks = 0
var failures: [String] = []

func expectEqual<V: Equatable>(_ actual: V, _ expected: V, _ label: String) {
    checks += 1
    if actual != expected {
        failures.append("\(label): expected \(expected), got \(actual)")
    }
}

func expectMove(
    _ items: [String], current: Int, from: Int, to: Int,
    gives expectedItems: [String], current expectedIndex: Int
) {
    let queue = QueueManager<String>()
    let spy = DelegateSpy()
    spy.queue = queue
    queue.delegate = spy
    queue.add(items)
    _ = try! queue.jump(to: current)
    spy.calls = []

    let label = "\(items.joined()) playing \(items[current]), move(\(from), \(to))"
    do {
        try queue.moveItem(fromIndex: from, toIndex: to)
    } catch {
        failures.append("\(label): threw \(error)")
        return
    }
    expectEqual(queue.items, expectedItems, "\(label) items")
    expectEqual(queue.currentIndex, expectedIndex, "\(label) currentIndex")
    expectEqual(queue.current, items[current], "\(label) current item")
    expectEqual(spy.calls, [], "\(label) delegate calls")
}

let abcd = ["A", "B", "C", "D"]

// Across the current item, in both directions.
expectMove(abcd, current: 1, from: 3, to: 0, gives: ["D", "A", "B", "C"], current: 2)
expectMove(abcd, current: 1, from: 0, to: 3, gives: ["B", "C", "D", "A"], current: 0)
// Onto the current item's own position.
expectMove(abcd, current: 1, from: 3, to: 1, gives: ["A", "D", "B", "C"], current: 2)
expectMove(abcd, current: 1, from: 0, to: 1, gives: ["B", "A", "C", "D"], current: 0)
// Not across the current item.
expectMove(abcd, current: 1, from: 2, to: 3, gives: ["A", "B", "D", "C"], current: 1)
expectMove(abcd, current: 2, from: 1, to: 0, gives: ["B", "A", "C", "D"], current: 2)
// The current item itself.
expectMove(abcd, current: 1, from: 1, to: 3, gives: ["A", "C", "D", "B"], current: 3)
expectMove(abcd, current: 2, from: 2, to: 0, gives: ["C", "A", "B", "D"], current: 0)
expectMove(abcd, current: 1, from: 1, to: 1, gives: abcd, current: 1)
// `toIndex` past the end.
expectMove(abcd, current: 1, from: 1, to: 99, gives: ["A", "C", "D", "B"], current: 3)
expectMove(abcd, current: 1, from: 0, to: 4, gives: ["B", "C", "D", "A"], current: 0)
expectMove(abcd, current: 1, from: 2, to: 99, gives: ["A", "B", "D", "C"], current: 1)
// A queue of one item.
expectMove(["A"], current: 0, from: 0, to: 0, gives: ["A"], current: 0)
expectMove(["A"], current: 0, from: 0, to: 5, gives: ["A"], current: 0)

// An operation that throws must release the lock, or the next call from another
// thread waits forever.
func expectUsableAfterThrow(_ label: String, _ operation: (QueueManager<String>) throws -> Void) {
    let queue = QueueManager<String>()
    queue.add(["A"])
    var threw = false
    do { try operation(queue) } catch { threw = true }
    expectEqual(threw, true, "\(label) throws")

    let answered = DispatchSemaphore(value: 0)
    Thread.detachNewThread {
        _ = queue.currentIndex
        answered.signal()
    }
    expectEqual(answered.wait(timeout: .now() + 2), .success, "\(label) releases the lock")
}

expectUsableAfterThrow("add at 5") { try $0.add(["B"], at: 5) }
expectUsableAfterThrow("jump to 5") { try $0.jump(to: 5) }
expectUsableAfterThrow("move from 5") { try $0.moveItem(fromIndex: 5, toIndex: 0) }
expectUsableAfterThrow("remove at 5") { _ = try $0.removeItem(at: 5) }

if failures.isEmpty {
    print("QueueManager: \(checks) checks passed")
} else {
    failures.forEach { print("FAIL \($0)") }
    print("QueueManager: \(failures.count) of \(checks) checks failed")
    exit(1)
}
