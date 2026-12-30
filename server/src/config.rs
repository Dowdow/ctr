//! Settings read once from the environment at startup (README, "Environment variables").
use crate::address::Cidr;

pub struct Config {
    /// rooms open at the same time (env MAX_ROOMS)
    pub max_rooms: usize,
    /// rooms open at the same time created from one address (env MAX_ROOMS_PER_ADDRESS): one client can't fill the
    /// server
    pub rooms_per_address: usize,
    /// lockstep input delay in frames (env INPUT_DELAY): more hides more latency but steering feels later
    /// (1 frame ≈ 33 ms)
    pub input_delay: usize,
    /// tests only (env CTR_TEST_MODE=1): lets pages use their simulation test switches (?testitems, ?testfinish).
    /// Off in production: a switch set on one page only would desync that player.
    pub test_mode: bool,
    /// asked before opening or joining a room (env SERVER_PASSWORD), None: anyone may. The page itself stays public: it
    /// holds no game data and plays solo
    pub password: Option<String>,
    /// reverse proxies whose X-Forwarded-For is believed (env TRUSTED_PROXIES); empty: the header is never read
    pub trusted_proxies: Vec<Cidr>,
}

impl Default for Config {
    fn default() -> Config {
        Config {
            max_rooms: 64,
            rooms_per_address: 4,
            input_delay: 3,
            test_mode: false,
            password: None,
            trusted_proxies: Vec::new(),
        }
    }
}

impl Config {
    /// Panics on an invalid TRUSTED_PROXIES: a security setting is not silently ignored.
    pub fn from_env() -> Config {
        let d = Config::default();
        Config {
            max_rooms: env_number("MAX_ROOMS", d.max_rooms, 1, 10_000),
            rooms_per_address: env_number("MAX_ROOMS_PER_ADDRESS", d.rooms_per_address, 1, 10_000),
            input_delay: env_number("INPUT_DELAY", d.input_delay, 1, 15),
            test_mode: std::env::var("CTR_TEST_MODE").is_ok_and(|v| v == "1"),
            password: std::env::var("SERVER_PASSWORD").ok().filter(|p| !p.is_empty()),
            trusted_proxies: Cidr::parse_list(&std::env::var("TRUSTED_PROXIES").unwrap_or_default())
                .unwrap_or_else(|bad| panic!("TRUSTED_PROXIES: invalid address or range {bad:?}")),
        }
    }
}

/// Reads a number from the environment, clamped to [min, max]; unset or invalid gives the default.
fn env_number(name: &str, default: usize, min: usize, max: usize) -> usize {
    std::env::var(name)
        .ok()
        .and_then(|v| v.trim().parse().ok())
        .unwrap_or(default)
        .clamp(min, max)
}
