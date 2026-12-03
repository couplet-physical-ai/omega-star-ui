use crate::commands::Callback;

pub(crate) fn authenticate(_url: &str, _callback_scheme: &str) -> Result<Callback, String> {
    Err("unsupported".into())
}

pub(crate) fn cancel() -> Result<(), String> {
    Err("unsupported".into())
}
