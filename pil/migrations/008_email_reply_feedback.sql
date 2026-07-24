ALTER TABLE brief_deliveries
  ADD CONSTRAINT brief_deliveries_user_id_id_key
  UNIQUE (user_id, id);

CREATE TABLE brief_delivery_items (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  delivery_id UUID NOT NULL,
  brief_item_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (delivery_id, brief_item_id),
  FOREIGN KEY (user_id, delivery_id)
    REFERENCES brief_deliveries(user_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (user_id, brief_item_id)
    REFERENCES brief_items(user_id, id)
    ON DELETE CASCADE
);

CREATE INDEX brief_delivery_items_user_delivery_idx
  ON brief_delivery_items (user_id, delivery_id);
