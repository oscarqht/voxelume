// Run only in a fresh working directory, with the pinned Mojang 26.1 server classpath.
import com.google.gson.Gson;
import java.nio.file.*;
import java.util.*;
import net.minecraft.SharedConstants;
import net.minecraft.world.Container;
import net.minecraft.world.level.block.entity.ComparatorBlockEntity;
import net.minecraft.world.item.ItemStack;
import net.minecraft.network.chat.Component;
import net.minecraft.core.component.DataComponents;
import net.minecraft.resources.Identifier;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.*;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.gametest.framework.*;
import net.minecraft.server.*;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.packs.repository.*;
import net.minecraft.world.entity.MoverType;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.level.block.*;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.storage.*;
import net.minecraft.world.phys.*;
import static net.minecraft.world.level.block.state.properties.BlockStateProperties.*;

class CircuitServer {
    record Lane(int center, int dx, int dz) {}
    record Item(int slot, String id, int count, String name) {}
    record Refill(int feed, Item[] items) {}
    record Step(int duration, Map<Integer,Item[]> stock, Refill refill, int[] face, Integer deck, boolean riding,
                int[] pressed, boolean[] outputs, boolean[] controls, int[] edges, int[] targets,
                boolean primary, int width, Lane lane, Map<Integer,String> blocks) {}
    record Scenario(Map<Integer,Item[]> inventory, int[] filters, Integer intake, int vaultTicks, int width, int length, String[] palette, int[] ids, int[] nodes, int[] outputs,
                    int[] controls, Step[] steps, boolean timed, boolean delayed, int sequence,
                    String[] parts, boolean hold) {}
    record Result(int completed, int ticks, String fault) {}
    static final Gson json = new Gson();
    static final String TEST = "voxelume:circuit";
    final Scenario s;
    final GameTestServer server;
    final BlockState[] palette;
    final Set<String> changed = new HashSet<>();
    final Map<Integer,Integer> baseline = new HashMap<>();
    ServerLevel level;
    Player player;
    int step, elapsed, ticks, laneIndex, clearAt;
    boolean crossing;
    final Set<Integer> triggered = new HashSet<>();
    int[] first, high, transitions;
    boolean[] last;

    public static void main(String[] args) throws Exception {
        var scenario = json.fromJson(Files.readString(Path.of("scenario.json")), Scenario.class);
        SharedConstants.tryDetectVersion();
        Bootstrap.bootStrap();
        var storage = LevelStorageSource.createDefault(Path.of("worlds")).createAccess("circuit");
        // Reserve a bounded GameTest window. The verdict comes ONLY from the tick listener,
        // never from server exit status, test discovery or the empty fixture.
        var pack = storage.getLevelPath(LevelResource.DATAPACK_DIR).resolve("voxelume");
        Files.createDirectories(pack.resolve("data/voxelume/test_instance"));
        Files.writeString(pack.resolve("pack.mcmeta"), """
            {"pack":{"description":"Voxelume","min_format":101,"max_format":101}}
            """);
        Files.writeString(pack.resolve("data/voxelume/test_instance/circuit.json"), """
            {"type":"minecraft:block_based","environment":"minecraft:default","max_ticks":10000,
             "setup_ticks":9000,"structure":"minecraft:empty","required":true}
            """);
        var available = ServerPacksSource.createPackRepository(storage);
        available.reload();
        var packs = new PackRepository(sink -> available.getAvailablePacks().stream()
            .filter(p -> Set.of("vanilla", "file/voxelume").contains(p.getId())).forEach(sink));
        MinecraftServer.spin(thread -> {
            var server = GameTestServer.create(thread, storage, packs, Optional.of(TEST), false, 1);
            var run = new CircuitServer(server, scenario);
            server.addTickable(run::tick);
            return server;
        });
    }

    CircuitServer(GameTestServer server, Scenario s) {
        this.s = s;
        this.server = server;
        palette = new BlockState[s.palette.length];
    }
    BlockPos pos(int i) { return new BlockPos(i % s.width, 96 + i / (s.width*s.length), i / s.width % s.length); }
    String xyz(int i) { return "(" + pos(i).offset(0,-96,0).toShortString() + ")"; }
    BlockState state(int i) { return level.getBlockState(pos(i)); }
    String name(BlockState b) { return BuiltInRegistries.BLOCK.getKey(b.getBlock()).getPath(); }
    boolean active(BlockState b) {
        return b.getValueOrElse(LIT,false) || b.getValueOrElse(OPEN,false) || b.getValueOrElse(EXTENDED,false);
    }
    static class Fault extends RuntimeException { Fault(String message) { super(message); } }
    void fail(int i, String message) {
        String via = s.steps[step].pressed.length == 0 ? "initial" : "input " + xyz(s.steps[step].pressed[0]);
        var signals = new StringBuilder();
        var nearest = Arrays.stream(s.nodes).boxed().sorted(Comparator.comparingInt(j -> pos(j).distManhattan(pos(i))));
        for (int j : nearest.limit(24).toList()) {
            var b = state(j);
            if (level.getBlockEntity(pos(j)) instanceof ComparatorBlockEntity c)
                signals.append(" comparator").append(xyz(j)).append("=").append(c.getOutputSignal());
            else if (b.hasProperty(POWER)) signals.append(" dust").append(xyz(j)).append("=").append(b.getValue(POWER));
            else if (b.hasProperty(POWERED) || b.hasProperty(LIT) || b.hasProperty(EXTENDED))
                signals.append(" ").append(name(b)).append(xyz(j)).append("=").append(b.getValueOrElse(POWERED,active(b)));
            if (signals.length() > 190) break;
        }
        throw new Fault("step " + step + " tick " + elapsed + " " + via + " → " + xyz(i) + ": " + message + "; observed " + state(i) + ";" + signals);
    }
    Container container(int i) {
        var block = level.getBlockEntity(pos(i));
        if (!(block instanceof Container)) fail(i,"missing container");
        return (Container)block;
    }
    ItemStack stack(Item item) {
        var type = BuiltInRegistries.ITEM.getOptional(Identifier.parse(item.id)).orElseThrow();
        var stack = new ItemStack(type,item.count);
        if (item.name != null) stack.set(DataComponents.CUSTOM_NAME,Component.literal(item.name));
        return stack;
    }
    void fill(int i, Item[] items) {
        var box = container(i);
        if (!box.isEmpty()) fail(i,"intake stalled before refill");
        for (var item : items) box.setItem(item.slot,stack(item));
        box.setChanged();
    }
    void checkStock(int i, Item[] expected) {
        var box = container(i);
        var remaining = new ArrayList<ItemStack>();
        for (int n=0; n<box.getContainerSize(); n++) {
            var actual = box.getItem(n);
            if (state(i).getBlock() instanceof HopperBlock) {
                var target = ItemStack.EMPTY;
                for (var item : expected) if (item.slot == n) target = stack(item);
                if (!ItemStack.matches(target,actual)) fail(i,"hopper slot " + n + " expected " + target + ", got " + actual);
            }
            if (!actual.isEmpty()) remaining.add(actual.copy());
        }
        for (var item : expected) {
            var target = stack(item);
            int missing = item.count;
            for (var actual : remaining) if (ItemStack.isSameItemSameComponents(target,actual)) {
                int take = Math.min(missing,actual.getCount());
                actual.shrink(take);
                missing -= take;
            }
            if (missing != 0) fail(i,"missing " + missing + " " + item.id + "; check hopper direction and filter strength");
        }
        for (var actual : remaining) if (!actual.isEmpty()) fail(i,"unexpected stock: " + actual);
    }
    void load() {
        level = server.overworld();
        for (int x=0; x<s.width; x+=16) for (int z=0; z<s.length; z+=16)
            level.setChunkForced(x/16,z/16,true);
        var info = new GameTestInfo(GameTestServer.getTestsForSelection(server.registryAccess(), TEST).findFirst().orElseThrow(),
            Rotation.NONE, level, RetryOptions.noRetries());
        player = new GameTestHelper(info).makeMockServerPlayerInLevel();
        player.snapTo(-2, 100, -2);
        // Paste the full selection before notifying neighbours (doors and piston heads are paired).
        for (int i=0; i<s.ids.length; i++) {
            int id = s.ids[i];
            if (id == 0) continue;
            if (palette[id] == null) try {
                palette[id] = BlockStateParser.parseForBlock(BuiltInRegistries.BLOCK, s.palette[id], false).blockState();
            } catch (com.mojang.brigadier.exceptions.CommandSyntaxException e) {
                fail(i, "invalid Java state " + s.palette[id]);
            }
            level.setBlock(pos(i),palette[id],Block.UPDATE_SKIP_ALL_SIDEEFFECTS);
        }
        s.inventory.forEach(this::fill);
        for (int i=0; i<s.ids.length; i++) if (s.ids[i]!=0)
            level.updateNeighborsAt(pos(i),state(i).getBlock(),null);
    }
    void move(double dx, double dz) {
        var before = player.position();
        player.move(MoverType.SELF,new Vec3(dx,-0.08,dz));
        player.applyEffectsFromBlocks(before,player.position());
    }
    int lanes(Step a) { return a.face == null ? 1 : 3; }
    Vec3 approach(Step a, int lane) {
        var l = a.lane;
        int offset = a.face == null ? 0 : lane-1;
        int back = a.face != null || name(state(a.pressed[0])).endsWith("pressure_plate") ? 2 : 1;
        return Vec3.atBottomCenterOf(pos(l.center)).add(offset-back*l.dx,0,-back*l.dz);
    }
    int strength(int i) {
        if (level.getBlockEntity(pos(i)) instanceof ComparatorBlockEntity c) return c.getOutputSignal();
        fail(i,"missing comparator");
        return -1;
    }
    int signal(int i, BlockState b) {
        if (b.getBlock() instanceof ComparatorBlock) return strength(i);
        if (b.hasProperty(POWER)) return b.getValue(POWER);
        return b.getValueOrElse(POWERED,false) || b.getValueOrElse(LIT,false) ? 15 : 0;
    }
    // Walk from the landing, not a teleport onto the payload. After boarding, only
    // piston collisions and gravity move the passenger until the exit walk.
    static final int WALK = 20;
    Vec3 landing(int deck) { return Vec3.atBottomCenterOf(pos(deck).above()).add(0,0,4); }
    void walkLanding(int deck, boolean enter, int frame) {
        var floor = Vec3.atBottomCenterOf(pos(deck).above());
        if (!active(state(deck+s.width*s.length+s.width))) fail(deck,"door closed during traversal");
        move(0,enter ? -.2 : .2);
        var goal = floor.add(0,0,.2*(enter ? WALK-frame : frame));
        if (player.position().distanceTo(goal) > .05 || !level.noCollision(player,player.getBoundingBox()))
            fail(deck,enter ? "blocked or unsafe entry" : "blocked or unsafe exit");
    }
    final Map<Integer,BlockState> home = new HashMap<>();
    int lastDeck;
    double fall;
    void sampleLift(Step a) {
        int layer = s.width * s.length;
        int from = s.steps[step-1].deck;
        var platform = palette[s.ids[s.steps[0].deck]].getBlock();
        for (int gate : s.outputs) {
            var door = state(gate);
            int below = gate - layer - s.width;
            var top = state(gate+layer);
            if (!(door.getBlock() instanceof DoorBlock) || door.getBlock() != top.getBlock() || active(door) != active(top))
                fail(gate,"broken landing door or mismatched halves");
            if (active(door) && (state(below).getBlock() != platform ||
                    (below != a.deck && (below != from || lastDeck != from))))
                fail(gate,"unsafe open door: expected stationary platform at departure or destination");
        }
        int direction = Integer.signum(a.deck-from);
        int next = lastDeck + direction*layer;
        if (state(lastDeck).getBlock() != platform) {
            if (lastDeck == a.deck) fail(lastDeck,"deck overran destination; check stop and brake timing");
            if (state(next).getBlock() != platform && !name(state(next)).equals("moving_piston"))
                fail(lastDeck,"deck lost or moved in wrong direction toward " + xyz(a.deck));
            if (state(next).getBlock() == platform) lastDeck = next;
        }
        if (!a.riding) {
            move(0,0);
            if (player.position().distanceTo(landing(s.steps[0].deck)) > .05 || !level.noCollision(player,player.getBoundingBox()))
                fail(from,"empty recall displaced waiting passenger");
            return;
        }
        if (elapsed < WALK) {
            walkLanding(from,true,elapsed+1);
            return;
        }
        if (elapsed >= a.duration-WALK) {
            if (lastDeck != a.deck) fail(lastDeck,"not docked for exit at " + xyz(a.deck));
            walkLanding(a.deck,false,elapsed-(a.duration-WALK)+1);
            return;
        }
        var before = player.position();
        fall = Math.min(1, .98*(fall+.08));
        player.move(MoverType.SELF,new Vec3(0,-fall,0));
        player.applyEffectsFromBlocks(before,player.position());
        if (player.onGround()) fall = 0;
        var offset = player.position().subtract(Vec3.atBottomCenterOf(pos(lastDeck).above()));
        if (Math.abs(offset.y)>1.05 || Math.abs(offset.x)>.15 || Math.abs(offset.z)>.15 ||
                !level.noCollision(player,player.getBoundingBox())) fail(lastDeck,"passenger collision or fall: " + offset);
    }
    void start(Step a) {
        int count = s.outputs.length;
        first = new int[count]; high = new int[count]; transitions = new int[count];
        Arrays.fill(first,-1);
        last = step == 0 ? new boolean[count] : s.steps[step-1].outputs.clone();
        laneIndex = 0;
        crossing = false;
        clearAt = -1;
        triggered.clear();
        if (a.refill != null) fill(a.refill.feed,a.refill.items);
        if (a.deck != null) {
            lastDeck = step == 0 ? a.deck : s.steps[step-1].deck;
            fall = 0;
            if (step == 0) player.snapTo(landing(a.deck));
        }
        if (a.lane != null) {
            var l = a.lane;
            for (int n = lanes(a)-1; n >= 0; n--) {
                player.snapTo(approach(a,n));
                var box = player.getBoundingBox();
                if (!level.noCollision(player,box)) fail(l.center,"blocked approach");
                boolean blocked = false;
                for (int k=1; k<=10; k++) blocked |= !level.noCollision(player,box.move(l.dx*k*.2,0,l.dz*k*.2));
                if (!blocked) fail(l.center,"closed barrier leaked on lane " + (n+1));
            }
        }
    }
    void press(Step a) {
        for (int i : a.pressed) {
            var b = state(i);
            if (name(b).endsWith("pressure_plate")) {
                if (a.lane == null) player.snapTo(Vec3.atBottomCenterOf(pos(i)));
                if (a.lane == null) move(0,0);
                else for (int n=0; n<5 && !state(i).getValueOrElse(POWERED,false); n++) {
                    move(.2*a.lane.dx,.2*a.lane.dz);
                    if (Math.abs(player.getY()-pos(i).getY()) > .1) fail(i,"unsafe plate approach");
                }
            } else {
                var hit = new BlockHitResult(Vec3.atCenterOf(pos(i)),Direction.UP,pos(i),false);
                b.useWithoutItem(level,player,hit);
            }
            if (state(i).getValueOrElse(POWERED,false) == b.getValueOrElse(POWERED,false))
                fail(i,"control did not switch; check support, face and access");
        }
    }
    void sample(Step a) {
        for (int n=0; n<s.outputs.length; n++) {
            boolean value = active(state(s.outputs[n]));
            if (value) high[n]++;
            if (value != last[n]) {
                if (first[n] < 0) first[n] = elapsed;
                transitions[n]++;
                last[n] = value;
            }
        }
        if (s.intake != null && step > 0) {
            if (a.face != null && state(s.intake).getValueOrElse(ENABLED,true)) fail(s.intake,"door unlocked intake");
            if (a.primary && a.face == null) for (int i : s.filters) if (strength(i) >= 3) triggered.add(i);
        }
        if (step > 0) for (var entry : baseline.entrySet()) {
            int i = entry.getKey();
            var b = state(i);
            if (b.getBlock() == palette[s.ids[i]].getBlock() && signal(i,b) != entry.getValue())
                changed.add(name(b).replace("redstone_wall_torch","redstone_torch"));
        }
        var l = a.lane;
        if (a.deck != null && step > 0) sampleLift(a);
        if (l != null && a.face != null && clearAt < 0) {
            for (int i : a.face) if (!state(i).isAir() || !state(i-s.width).isAir() || !state(i+s.width).isAir()) return;
            clearAt = elapsed;
        }
        if (l != null && laneIndex < lanes(a)) {
            var gate = state(l.center);
            if (gate.isAir() || gate.getValueOrElse(OPEN,false)) {
                crossing = true;
                move(.2*l.dx,.2*l.dz);
                if (Math.abs(player.getY()-pos(l.center).getY()) > .1) fail(l.center,"unsafe floor");
                var delta = player.position().subtract(Vec3.atBottomCenterOf(pos(l.center)));
                if (delta.x*l.dx + delta.z*l.dz >= (a.face == null ? .95 : 1.95)) {
                    crossing = false;
                    if (++laneIndex < lanes(a)) player.snapTo(approach(a,laneIndex));
                }
            } else if (crossing) fail(l.center,"closed during traversal");
        } else if (l == null && a.deck == null && elapsed == 4) player.snapTo(-2,100,-2);
    }
    void verify(Step a) {
        int lamp = Integer.MAX_VALUE, piston = Integer.MAX_VALUE;
        for (int n=0; n<s.outputs.length; n++) {
            int i = s.outputs[n];
            var b = state(i);
            if (b.getBlock() != palette[s.ids[i]].getBlock() || active(b) != a.outputs[n])
                fail(i,"expected " + name(palette[s.ids[i]]) + " active=" + a.outputs[n] + " after " + elapsed + " game ticks");
            if (b.getBlock() instanceof DoorBlock && level.getBlockState(pos(i).above()).getValueOrElse(OPEN,!a.outputs[n]) != a.outputs[n])
                fail(i,"door halves disagree");
            if (!a.primary) continue;
            if (a.edges[n] >= 0 && first[n] < 0) fail(i,"no transition; check wire direction, strength and actuator clearance");
            if (s.hold && a.edges[n] < 0 && first[n] >= 0) fail(i,"latch glitched while locked");
            if (a.width > 0 && (high[n] != a.width || transitions[n] != 2)) fail(i,"pulse lasted " + high[n] + " game ticks, expected " + a.width);
            if (first[n] < 0) continue;
            if (b.getBlock() instanceof RedstoneLampBlock) lamp = Math.min(lamp,first[n]);
            if (b.hasProperty(EXTENDED)) piston = Math.min(piston,first[n]);
            if (a.targets == null && a.edges[n] >= 0 && (s.timed ? first[n] != 2*a.edges[n] : s.delayed && first[n] == 0))
                fail(i,"transition at game tick " + first[n] + ", expected " + (s.timed ? 2*a.edges[n] : "a delay"));
        }
        if (a.primary && s.sequence != 0 && (lamp == Integer.MAX_VALUE || piston == Integer.MAX_VALUE || s.sequence*(piston-lamp)<=0))
            fail(s.outputs[0],"wrong order: lamp " + lamp + ", piston " + piston);
        // A requested delay is to the first requested output, not every downstream
        // actuator. Keep the independent checks for missing edges and chain order.
        if (a.primary && a.targets != null && (s.timed || s.delayed)) {
            int expected = Integer.MAX_VALUE, observed = Integer.MAX_VALUE, at = a.targets[0];
            for (int n=0; n<s.outputs.length; n++) for (int target : a.targets) if (target == s.outputs[n]) {
                if (a.edges[n] >= 0) expected = Math.min(expected,2*a.edges[n]);
                if (first[n] >= 0 && first[n] < observed) { observed = first[n]; at = target; }
            }
            if (observed == Integer.MAX_VALUE || (s.timed ? observed != expected : observed == 0))
                fail(at,"first requested output at game tick " + observed + ", expected " + (s.timed ? expected : "a delay"));
        }
        for (int n=0; n<s.controls.length; n++) {
            int i = s.controls[n];
            if (state(i).getBlock()!=palette[s.ids[i]].getBlock() || state(i).getValueOrElse(POWERED,false)!=a.controls[n]) fail(i,"control did not reset");
        }
        a.blocks.forEach((i,expected) -> { if (!name(state(i)).equals(expected)) fail(i,"expected piston path to contain " + expected); });
        if (a.lane != null && laneIndex != lanes(a)) fail(a.lane.center,"player could not cross; check headroom, floor and closing delay");
        if (a.stock != null) {
            a.stock.forEach(this::checkStock);
            boolean collecting = a.primary && a.face == null;
            if (state(s.intake).getValueOrElse(ENABLED,!collecting) != collecting) fail(s.intake,"expected intake enabled=" + collecting);
            for (int i : s.filters) {
                if (strength(i) != 2) fail(i,"expected reset strength 2, got " + strength(i));
                if (collecting) {
                    var filter = pos(i).relative(state(i).getValue(HORIZONTAL_FACING));
                    if (!(level.getBlockEntity(filter) instanceof Container)) fail(i,"missing filter hopper");
                    var seed = ((Container)level.getBlockEntity(filter)).getItem(0);
                    var batch = a.refill != null ? a.refill.items : s.inventory.get(s.intake + s.width*s.length);
                    boolean expected = Arrays.stream(batch).anyMatch(item -> ItemStack.isSameItemSameComponents(seed,stack(item)));
                    if (triggered.contains(i) != expected) fail(i,"batch threshold 3: expected trigger=" + expected);
                }
            }
        }
        if (a.lane != null && a.face != null && s.vaultTicks >= 0 && clearAt != s.vaultTicks)
            fail(a.lane.center,"vault cleared at game tick " + clearAt + ", expected " + s.vaultTicks);
        if (a.deck != null) {
            if (lastDeck != a.deck) fail(lastDeck,"did not reach " + xyz(a.deck));
            if (step == 0) for (int i : s.nodes) home.put(i,state(i));
            if (step == s.steps.length-1) {
                if (!a.deck.equals(s.steps[0].deck)) fail(a.deck,"missing return trip");
                home.forEach((i,b) -> { if (state(i) != b) fail(i,"failed to reset to " + b); });
            }
        }
        if (step == 0) for (int i : s.nodes) {
            if (state(i).getBlock()!=palette[s.ids[i]].getBlock()) fail(i,"missing component after paste");
            String part = name(state(i)).replace("redstone_wall_torch","redstone_torch");
            if (Arrays.asList(s.parts).contains(part)) baseline.put(i,signal(i,state(i)));
        }
        if (step == s.steps.length-1) for (String part : s.parts)
            if (!changed.contains(part)) fail(s.controls[0],"no signal change in " + part);
    }
    void finish(String fault) {
        try {
            Files.writeString(Path.of("result.json"), json.toJson(new Result(step,ticks,fault)), StandardOpenOption.CREATE_NEW);
        } catch (java.io.IOException e) { throw new java.io.UncheckedIOException(e); }
        server.halt(false);
    }
    void tick() {
        if (server.getTickCount()<10) return;
        try {
            if (level == null) load();
            Step a = s.steps[step];
            if (elapsed == 0) start(a);
            if (elapsed == (a.riding ? WALK : 0)) press(a);
            sample(a);
            ticks++;
            if (++elapsed < a.duration) return;
            verify(a);
            elapsed = 0;
            if (++step == s.steps.length) finish(null);
        } catch (Fault e) { finish(e.getMessage()); }
    }
}
