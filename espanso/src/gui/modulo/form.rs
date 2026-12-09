/*
 * This file is part of espanso.
 *
 * Copyright (C) 2019-2021 Federico Terzi
 *
 * espanso is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * espanso is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with espanso.  If not, see <https://www.gnu.org/licenses/>.
 */

use serde::Serialize;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::convert::TryInto;

use crate::gui::{FormField, FormPreview, FormUI};

use super::manager::ModuloManager;

pub trait ModuloFormUIOptionProvider {
    fn get_post_form_delay(&self) -> usize;
    fn get_max_form_width(&self) -> usize;
    fn get_max_form_height(&self) -> usize;
}

pub struct ModuloFormUI<'a> {
    manager: &'a ModuloManager,
    option_provider: &'a dyn ModuloFormUIOptionProvider,
}

impl<'a> ModuloFormUI<'a> {
    pub fn new(
        manager: &'a ModuloManager,
        option_provider: &'a dyn ModuloFormUIOptionProvider,
    ) -> Self {
        Self {
            manager,
            option_provider,
        }
    }
}

impl FormUI for ModuloFormUI<'_> {
    fn show(
        &self,
        layout: &str,
        fields: &HashMap<String, FormField>,
        preview: Option<&FormPreview>,
    ) -> anyhow::Result<Option<HashMap<String, String>>> {
        // xpando: its own window first; the native one when that is not available.
        let result =
            match super::xpando_form::show(layout, convert_fields_into_object(fields), preview)? {
                super::xpando_form::Outcome::Answered(answers) => Ok(if answers.is_empty() {
                    None
                } else {
                    Some(answers)
                }),
                super::xpando_form::Outcome::Unavailable => self.show_native(layout, fields),
            };

        let post_form_delay = self.option_provider.get_post_form_delay();
        if post_form_delay > 0 {
            std::thread::sleep(std::time::Duration::from_millis(
                post_form_delay.try_into().unwrap(),
            ));
        }

        result
    }
}

impl ModuloFormUI<'_> {
    fn show_native(
        &self,
        layout: &str,
        fields: &HashMap<String, FormField>,
    ) -> anyhow::Result<Option<HashMap<String, String>>> {
        let modulo_form_config = ModuloFormConfig {
            title: "xpando",
            layout,
            fields: convert_fields_into_object(fields),
            max_form_width: self.option_provider.get_max_form_width(),
            max_form_height: self.option_provider.get_max_form_height(),
        };

        let json_config = serde_json::to_string(&modulo_form_config)?;
        let output = self
            .manager
            .invoke(&["form", "-j", "-i", "-"], &json_config)?;
        let json: Result<HashMap<String, String>, _> = serde_json::from_str(&output);
        match json {
            Ok(json) => {
                if json.is_empty() {
                    Ok(None)
                } else {
                    Ok(Some(json))
                }
            }
            Err(error) => Err(error.into()),
        }
    }
}

#[derive(Debug, Serialize)]
struct ModuloFormConfig<'a> {
    title: &'a str,
    layout: &'a str,
    fields: Map<String, Value>,
    max_form_width: usize,
    max_form_height: usize,
}

/// Adds a question's extra settings (never overriding the ones already there) to its JSON.
fn with_extra(mut value: Value, extra: &HashMap<String, String>) -> Value {
    if let Some(obj) = value.as_object_mut() {
        for (key, v) in extra {
            obj.entry(key.clone())
                .or_insert_with(|| Value::String(v.clone()));
        }
    }
    value
}

fn convert_fields_into_object(fields: &HashMap<String, FormField>) -> Map<String, Value> {
    let mut obj = Map::new();
    for (name, field) in fields {
        let value = match field {
            FormField::Text {
                default,
                multiline,
                extra,
            } => with_extra(
                json!({
                  "type": "text",
                  "default": default,
                  "multiline": multiline,
                }),
                extra,
            ),
            FormField::Choice {
                default,
                values,
                extra,
            } => with_extra(
                json!({
                  "type": "choice",
                  "default": default,
                  "values": values,
                }),
                extra,
            ),
            FormField::List {
                default,
                values,
                separator,
            } => json!({
              "type": "list",
              "default": default,
              "values": values,
              "separator": separator,
            }),
        };
        obj.insert(name.clone(), value);
    }
    obj
}
