import { daysAhead } from "./glide";
import type { Phone } from "./phone";
import { laneDayAhead, LANE_TEXT, STALLERS } from "./vault";

/**
 * Puts the stream `depth` px into the lane's slot, fills the lane day a flick
 * up reaches with what cuts glides most (math, Bases, a wide table and code),
 * and returns that day, to empty it again with `phone.fillSlot(undefined,
 * day)`.
 */
export async function fillLaneAhead(phone: Phone, depth: number): Promise<string> {
    await phone.startInLane("", depth);
    const sizes = await phone.laneSizes();
    const day = laneDayAhead("up", daysAhead("up", { ...sizes, depth }));
    await phone.fillSlot(`${STALLERS.join("\n")}\n\n${LANE_TEXT}`, day);
    return day;
}
