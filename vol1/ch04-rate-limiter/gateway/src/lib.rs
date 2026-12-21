//! Rate-limiting gateway for chapter 3.
//!
//! `algorithms` holds the five limiters (each one an atomic Redis Lua script),
//! `config` loads the rules file and decides which rule and which key a request
//! counts against.

pub mod algorithms;
pub mod config;
