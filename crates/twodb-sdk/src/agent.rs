//! Calls that an AI decided to make.
use crate::{Error, MethodInfo, Principal, Result, SpaceId, UserId, runtime::Context};
use serde_json::Value;

/// Reaches the methods of all other plugins by their names, with exactly the access of one user. From [`Cx::as_agent`](crate::Cx::as_agent).
///
/// Offered are public methods that give one result. Never: those with `tool = false`, `interactive_only` or `only`, also not through
/// another plugin, and those of the plugin whose AI this is.
#[derive(Clone)]
pub struct AsAgent {
    context: Context,
    plugin: &'static str,
}

impl AsAgent {
    pub(crate) fn new(from: &Context, plugin: &'static str, user: UserId) -> Self {
        let context = Context {
            caller: Principal::Agent { plugin, user },
            origin: crate::runtime::Origin::Other,
            admin_method: false,
            out: None,
            news: Default::default(),
            agent: Some(plugin),
            depth: from.depth + 1,
            ..from.clone()
        };
        AsAgent { context, plugin }
    }
    fn is_own(&self, method: &str) -> bool {
        method.split('.').next() == Some(self.plugin)
    }

    /// What can be called now, by name. Plugins that are switched off are left out. What a method does is the description of its request.
    /// `spaces` is always given.
    pub fn methods(&self) -> Vec<MethodInfo> {
        let mut all = self.context.host.open_methods();
        all.retain(|m| !self.is_own(m.name));
        all
    }
    pub fn spaces(&self) -> &[SpaceId] {
        &self.context.scope.spaces
    }
    /// With fewer spaces.
    pub fn in_spaces(&self, spaces: &[SpaceId]) -> Result<Self> {
        if spaces.iter().any(|s| !self.context.scope.spaces.contains(s)) {
            return Err(Error::new("scope.space_not_selected", "The user did not select this space."));
        }
        let mut new = self.clone();
        new.context.scope.spaces = spaces.to_vec();
        Ok(new)
    }
    /// Whether there is such a method and it can read this input. For a call that is saved and made later.
    pub fn check(&self, method: &str, input: Value) -> Result<()> {
        if self.is_own(method) {
            return Err(Error::new("method_not_found", format!("There is no method {method:?}.")));
        }
        self.context.host.check_open(method, input)
    }
    pub async fn call(&self, method: &str, input: Value) -> Result<Value> {
        if self.is_own(method) {
            return Err(Error::new("method_not_found", format!("There is no method {method:?}.")));
        }
        self.context.host.call_open(method, input, self.context.clone()).await
    }
}
